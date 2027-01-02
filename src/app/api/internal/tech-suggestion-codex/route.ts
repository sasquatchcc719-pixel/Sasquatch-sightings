import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'
import { DAVID_CANVASS_USER_ID } from '@/lib/gps/canvassAutoStop'
import { matchesWebhookSecret } from '@/lib/webhook-auth'

const headers = { 'Cache-Control': 'private, no-store' }
const outcome = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    patch: z
      .string()
      .startsWith('diff --git ')
      .refine((value) => Buffer.byteLength(value) <= 200000),
    base: z.string().regex(/^[0-9a-f]{40}$/),
  }),
  z.object({ state: z.enum(['blocked', 'failed']) }),
])
const identity = z.object({
  id: z.uuid(),
  lease: z.uuid(),
  summary: z.string().trim().min(1).max(3000),
})

function allowed(request: Request) {
  const expected = process.env.SIGHTINGS_CODEX_WORKER_TOKEN
  return matchesWebhookSecret(
    expected ? `Bearer ${expected}` : undefined,
    request.headers.get('authorization'),
  )
}

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers })
}

export async function POST(request: Request) {
  if (!allowed(request)) return json({ error: 'Unauthorized' }, 401)

  const { data, error } = await createAdminClient()
    .rpc('claim_tech_suggestion_codex_job', {
      p_submitter: DAVID_CANVASS_USER_ID,
    })
    .maybeSingle()
  if (error) return json({ error: 'Could not read the queue.' }, 500)

  return json({ job: data })
}

export async function PATCH(request: Request) {
  if (!allowed(request)) return json({ error: 'Unauthorized' }, 401)

  const input = await request.json().catch(() => null)
  const identified = identity.safeParse(input)
  const result = outcome.safeParse(input)
  if (!identified.success || !result.success)
    return json({ error: 'Invalid result.' }, 400)
  const { id, lease, summary } = identified.data
  const { data: output } = result
  const db = createAdminClient()
  const { data: updated, error } = await db
    .from('tech_suggestions')
    .update({
      codex_state: output.state,
      codex_lease_until: null,
      codex_summary: summary,
      codex_base: output.state === 'ready' ? output.base : null,
      codex_patch: output.state === 'ready' ? output.patch : null,
    })
    .eq('id', id)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
    .eq('status', 'approved')
    .eq('codex_state', 'running')
    .eq('codex_lease', lease)
    .select('id')
    .maybeSingle()
  if (error) return json({ error: 'Could not save the result.' }, 500)
  if (updated) return json({ saved: true })

  // The worker can retry if an acknowledged database write lost its HTTP response.
  const { data: prior, error: priorError } = await db
    .from('tech_suggestions')
    .select('id')
    .eq('id', id)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
    .eq('codex_lease', lease)
    .eq('codex_state', output.state)
    .maybeSingle()
  if (priorError) return json({ error: 'Could not verify the result.' }, 500)
  return prior
    ? json({ saved: true })
    : json({ error: 'This run is no longer current.' }, 409)
}
