import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { createAdminClient } from '@/supabase/server'
import {
  approvePublishingDraft,
  getPublishingDraft,
  publishingMedia,
  PublishingError,
} from './queue'
import { draftRef } from './shared'

export const chatReviewUri = 'ui://sightings/publishing-review.html'
export const chatReviewMime = 'text/html;profile=mcp-app'
const reviewSeconds = 15 * 60

type Db = ReturnType<typeof createAdminClient>
type Ref = z.infer<typeof draftRef>

function approvalSignature(subject: string, ref: Ref, until: number) {
  const secret = Buffer.from(
    process.env.SIGHTINGS_PUBLISHING_TOKEN_KEY ?? '',
    'base64',
  )
  if (secret.length !== 32)
    throw new PublishingError('In-chat approval is unavailable.', 503)
  return createHmac('sha256', secret)
    .update(
      JSON.stringify([
        'sightings-chat-draft-approval',
        subject,
        ref.id,
        ref.revision,
        until,
      ]),
    )
    .digest()
}

export async function prepareChatPublishingReview(
  db: Db,
  subject: string,
  refs: Ref[],
) {
  const until = Math.floor(Date.now() / 1000) + reviewSeconds
  return Promise.all(
    refs.map(async (ref) => {
      const row = await getPublishingDraft(db, ref.id)
      if (
        row.revision !== ref.revision ||
        row.status !== 'draft' ||
        !row.destination
      ) {
        throw new PublishingError(
          'Ask Harry to open the current draft with its destination for review.',
          409,
        )
      }
      const media = await publishingMedia(
        db,
        ref.id,
        ref.revision,
        false,
        reviewSeconds,
      )
      return {
        row,
        media,
        approval: `${until}.${approvalSignature(subject, ref, until).toString('base64url')}`,
      }
    }),
  )
}

export async function approveFromChatReview(
  db: Db,
  subject: string,
  ref: Ref,
  approval: string,
) {
  const [expiration, encoded] = approval.split('.')
  const until = Number(expiration)
  const now = Math.floor(Date.now() / 1000)
  if (
    !Number.isSafeInteger(until) ||
    until <= now ||
    until > now + reviewSeconds
  )
    throw new PublishingError(
      'This review expired. Ask Harry to reopen the current draft.',
      409,
    )
  const actual = Buffer.from(encoded ?? '', 'base64url')
  const expected = approvalSignature(subject, ref, until)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new PublishingError(
      'Open the exact draft and approve it from its review card.',
      403,
    )
  return approvePublishingDraft(db, ref.id, ref.revision, subject)
}
