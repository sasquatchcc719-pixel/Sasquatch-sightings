'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'
import { techSuggestionsInboxPath } from '@/lib/tech/suggestions'
import { DAVID_CANVASS_USER_ID } from '@/lib/gps/canvassAutoStop'

type ReviewState = { error?: string }

export async function reviewTechSuggestion(
  _state: ReviewState,
  form: FormData,
): Promise<ReviewState> {
  const { canReview, user } = await getTechSuggestionAccess()
  if (!canReview || !user) return { error: 'Owner access is required.' }

  const id = z.uuid().safeParse(form.get('id'))
  const decision = z
    .enum(['approve', 'dismiss', 'implement', 'queue'])
    .safeParse(form.get('decision'))
  if (!id.success || !decision.success) return { error: 'Invalid decision.' }

  const db = createAdminClient()
  const { data: suggestion, error } = await db
    .from('tech_suggestions')
    .select('status, setting, codex_state')
    .eq('id', id.data)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
    .maybeSingle()
  if (error) return { error: 'Could not load this suggestion.' }

  const alreadyApproved =
    decision.data === 'implement' || decision.data === 'queue'
  const expectedStatus = alreadyApproved ? 'approved' : 'pending'
  const conflict = {
    error: 'This suggestion changed. Refresh to see its current status.',
  }
  if (suggestion?.status !== expectedStatus) return conflict

  const state = suggestion.codex_state
  if (
    state === 'queued' ||
    state === 'running' ||
    (decision.data === 'queue' && state === 'ready')
  )
    return conflict

  const now = new Date().toISOString()
  const queue = {
    codex_state: 'queued',
    codex_requested_at: now,
    codex_attempts: 0,
    codex_summary: null,
    codex_lease: null,
    codex_lease_until: null,
  }

  let changes
  switch (decision.data) {
    case 'implement':
      changes = {
        status: 'implemented',
        implemented_at: now,
        implemented_by: user.id,
      }
      break
    case 'queue':
      changes = queue
      break
    case 'dismiss':
      changes = { status: 'dismissed', reviewed_at: now, reviewed_by: user.id }
      break
    case 'approve':
      changes = {
        status: suggestion.setting ? 'applied' : 'approved',
        reviewed_at: now,
        reviewed_by: user.id,
        ...(suggestion.setting ? {} : queue),
      }
      break
  }

  const update = db
    .from('tech_suggestions')
    .update(changes)
    .eq('id', id.data)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
    .eq('status', expectedStatus)
  const { data: updated, error: updateError } = await (
    state ? update.eq('codex_state', state) : update.is('codex_state', null)
  )
    .select('id')
    .maybeSingle()
  if (updateError) return { error: 'Could not save your decision.' }
  if (!updated) return conflict

  revalidatePath(techSuggestionsInboxPath)
  return {}
}
