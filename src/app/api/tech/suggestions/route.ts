import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'
import { sendTelegramNotification } from '@/lib/telegram'
import {
  techSuggestionSettingKeys,
  techSuggestionSettings,
  techSuggestionsInboxPath,
} from '@/lib/tech/suggestions'
import {
  getTechSuggestionAccess,
  readTechSuggestionSettings,
} from '@/lib/tech/suggestions-server'

const headers = { 'Cache-Control': 'private, no-store' }
const submission = z.object({
  id: z.uuid(),
  screen: z
    .string()
    .max(250)
    .regex(/^\/(tech|field)(\/[\w-]+)*\/?$/),
  message: z.string().trim().min(1).max(2000),
  change: z
    .object({
      setting: z.enum(techSuggestionSettingKeys),
      value: z.boolean(),
    })
    .nullable(),
})

export async function GET() {
  const { canSuggest, canReview } = await getTechSuggestionAccess()
  if (!canSuggest && !canReview) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers })
  }

  try {
    return NextResponse.json(await readTechSuggestionSettings(), { headers })
  } catch {
    return NextResponse.json(
      { error: 'Could not load settings.' },
      { status: 500, headers },
    )
  }
}

export async function POST(request: Request) {
  const { user, canSuggest } = await getTechSuggestionAccess()
  if (!user || !canSuggest) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const body = request.headers
    .get('content-type')
    ?.startsWith('application/json')
    ? await request.json().catch(() => null)
    : null
  const parsed = submission.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Check the suggestion and try again.' },
      { status: 400 },
    )
  }

  const { id, screen, message, change } = parsed.data
  const db = createAdminClient()
  const { data: saved, error } = await db
    .from('tech_suggestions')
    .upsert(
      {
        id,
        submitter_user_id: user.id,
        screen,
        message,
        setting: change?.setting ?? null,
        proposed_value: change?.value ?? null,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    )
    .select('id')
    .maybeSingle()

  if (error) {
    return NextResponse.json(
      { error: 'Could not save your suggestion.' },
      { status: 500 },
    )
  }

  if (!saved) {
    const { data: existing } = await db
      .from('tech_suggestions')
      .select('screen, message, setting, proposed_value, telegram_sent_at')
      .eq('id', id)
      .eq('submitter_user_id', user.id)
      .maybeSingle()
    if (
      !existing ||
      existing.screen !== screen ||
      existing.message !== message ||
      existing.setting !== (change?.setting ?? null) ||
      existing.proposed_value !== (change?.value ?? null)
    ) {
      return NextResponse.json(
        { error: 'This suggestion changed. Try again.' },
        { status: 409 },
      )
    }
    return NextResponse.json({ notified: !!existing.telegram_sent_at })
  }

  const setting = change && techSuggestionSettings[change.setting]
  const summary =
    setting && change
      ? `${setting.label} → ${change.value ? setting.enabled : setting.disabled}`
      : 'Software feedback'
  const reviewUrl = `https://sightings.sasquatchcarpet.com${techSuggestionsInboxPath}?suggestion=${id}`
  const notified = await sendTelegramNotification(
    `New Sightings suggestion from David\n${summary}\nScreen: ${screen}\n\nReview: ${reviewUrl}`,
    { disablePreview: true },
  )
  if (notified) {
    const { error: receiptError } = await db
      .from('tech_suggestions')
      .update({ telegram_sent_at: new Date().toISOString() })
      .eq('id', id)
    if (receiptError)
      console.error('[tech/suggestions] Could not record Telegram delivery')
  }

  return NextResponse.json({ notified }, { status: 201 })
}
