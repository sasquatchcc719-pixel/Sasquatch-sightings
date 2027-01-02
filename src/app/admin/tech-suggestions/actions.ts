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
    .enum(['approve', 'dismiss', 'implement'])
    .safeParse(form.get('decision'))
  if (!id.success || !decision.success) return { error: 'Invalid decision.' }

  const db = createAdminClient()
  const { data: suggestion, error } = await db
    .from('tech_suggestions')
    .select('status, setting')
    .eq('id', id.data)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
    .maybeSingle()
  if (error) return { error: 'Could not load this suggestion.' }

  const implementing = decision.data === 'implement'
  const expectedStatus = implementing ? 'approved' : 'pending'
  if (suggestion?.status !== expectedStatus) {
    return {
      error:
        'This suggestion was already reviewed. Refresh to see its current status.',
    }
  }

  const now = new Date().toISOString()
  const changes = implementing
    ? { status: 'implemented', implemented_at: now, implemented_by: user.id }
    : {
        status:
          decision.data === 'dismiss'
            ? 'dismissed'
            : suggestion.setting
              ? 'applied'
              : 'approved',
        reviewed_at: now,
        reviewed_by: user.id,
      }

  const { data: updated, error: updateError } = await db
    .from('tech_suggestions')
    .update(changes)
    .eq('id', id.data)
    .eq('status', expectedStatus)
    .select('id')
    .maybeSingle()
  if (updateError) return { error: 'Could not save your decision.' }
  if (!updated)
    return {
      error:
        'This suggestion was already reviewed. Refresh to see its current status.',
    }

  revalidatePath(techSuggestionsInboxPath)
  return {}
}
