import { Sandbox } from '@vercel/sandbox'
import { createAdminClient } from '@/supabase/server'
import { DAILY_EDITS_TABLE } from '@/lib/daily-edit/store'

export const maxDuration = 800

const headers = { 'Cache-Control': 'private, no-store' }
const json = (body: Record<string, string>, status = 200) =>
  Response.json(body, { status, headers })

export async function GET(request: Request) {
  if (
    process.env.VERCEL_ENV !== 'production' ||
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return json({ error: 'Unauthorized' }, 401)
  }

  try {
    const db = createAdminClient()
    // A live claim sorts first. Leave it time to finish before starting another VM.
    const { data: next, error } = await db
      .from(DAILY_EDITS_TABLE)
      .select('claim_expires_at')
      .in('status', ['queued', 'processing'])
      .order('claim_expires_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()

    if (error) throw error
    if (!next) return json({ status: 'idle' })
    if (Date.parse(next.claim_expires_at ?? '') > Date.now()) {
      return json({ status: 'busy' })
    }

    const {
      SIGHTINGS_EDIT_RENDER_IMAGE: image,
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
      OPENAI_API_KEY: openAiKey,
      OPENAI_BASE_URL: openAiBaseUrl,
      SIGHTINGS_EDIT_MODEL: model,
      SIGHTINGS_NANO_BANANA_API_KEY: nanoBananaKey,
    } = process.env
    if (
      !image ||
      !/@sha256:[a-f0-9]{64}$/.test(image) ||
      !supabaseUrl ||
      !serviceRoleKey ||
      !openAiKey
    ) {
      throw new Error('The render worker is missing production configuration.')
    }

    const sandbox = await Sandbox.create({
      image,
      persistent: false,
      resources: { vcpus: 1 },
      timeout: 12 * 60_000,
      networkPolicy: {
        allow: [
          ...new Set([
            new URL(supabaseUrl).hostname,
            new URL(openAiBaseUrl || 'https://api.openai.com').hostname,
            'api.openai.com',
            ...(nanoBananaKey ? ['generativelanguage.googleapis.com'] : []),
          ]),
        ],
      },
    })

    try {
      // Run a single queue item. The worker claims it atomically in Supabase.
      const result = await sandbox.runCommand({
        cmd: '/usr/local/bin/node',
        cwd: '/worker',
        args: ['--import', 'tsx', 'scripts/run-daily-edit.ts'],
        env: {
          NODE_ENV: 'production',
          PATH: '/usr/local/bin:/usr/bin:/bin',
          NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
          SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
          OPENAI_API_KEY: openAiKey,
          SIGHTINGS_EDIT_STORED_LIBRARY: 'true',
          ...(openAiBaseUrl ? { OPENAI_BASE_URL: openAiBaseUrl } : {}),
          ...(model ? { SIGHTINGS_EDIT_MODEL: model } : {}),
          ...(nanoBananaKey
            ? { SIGHTINGS_NANO_BANANA_API_KEY: nanoBananaKey }
            : {}),
        },
      })
      if (result.exitCode !== 0)
        throw new Error('The render process exited early.')
      return json({ status: 'finished' })
    } finally {
      await sandbox.stop()
    }
  } catch (error) {
    console.error(
      '[cron/daily-edit] run failed',
      error instanceof Error ? error.name : 'UnknownError',
    )
    return json({ error: 'Could not run the daily edit worker.' }, 500)
  }
}
