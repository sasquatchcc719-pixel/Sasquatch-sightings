import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { createAdminClient } from '@/supabase/server'
import {
  answerTelegramCallback,
  clearTelegramActionButtons,
} from '@/lib/telegram'
import {
  PublishingError,
  publishingApprovalSnapshot,
  publishingMedia,
} from './queue'
import { channelKey, destination, draftRef, mediaKind } from './shared'
import {
  addTelegramReviewButtons,
  configuredTelegramReviewOwner,
  sendTelegramReviewText,
  sendTelegramReviewVideo,
  verifyTelegramReviewOwner,
} from './telegram-delivery'

const reviews = 'content_publishing_telegram_reviews'
const purpose = 'approve_publishing_drafts'
const lifetimeMs = 30 * 60_000
const activeStatuses = ['sending', 'pending']
const prefix = 'pr:'
const statuses = z.enum([
  'sending',
  'pending',
  'approved',
  'declined',
  'expired',
  'stale',
  'delivery_failed',
])
const snapshot = draftRef.extend({
  channel: channelKey,
  destination,
  mediaPath: z.string(),
  mediaKind,
  title: z.string(),
  caption: z.string(),
  link: z.string().nullable(),
})
const reviewRow = z.object({
  id: z.uuid(),
  attempt: z.number().int().nonnegative(),
  owner_id: z.uuid(),
  purpose: z.literal(purpose),
  test_mode: z.boolean(),
  status: statuses,
  items: z.array(snapshot).length(2),
  expires_at: z.string(),
  delivered_at: z.string().nullable(),
  decided_at: z.string().nullable(),
  telegram_chat_id: z.number().int(),
  telegram_user_id: z.number().int(),
  telegram_message_id: z.number().int().nullable(),
})
export const telegramReviewInput = z.object({
  drafts: z.array(draftRef).length(2),
})
export const telegramReviewReceipt = z.object({
  id: z.uuid(),
  test: z.boolean(),
  status: statuses,
  expiresAt: z.string(),
  deliveredAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  drafts: z.array(draftRef.extend({ channel: channelKey, destination })),
})

type Db = ReturnType<typeof createAdminClient>
type Review = z.infer<typeof reviewRow>
type Item = z.infer<typeof snapshot>

function receipt(review: Review) {
  const status =
    activeStatuses.includes(review.status) &&
    Date.parse(review.expires_at) <= Date.now()
      ? ('expired' as const)
      : review.status
  return {
    id: review.id,
    test: review.test_mode,
    status,
    expiresAt: review.expires_at,
    deliveredAt: review.delivered_at,
    decidedAt: review.decided_at,
    drafts: review.items.map(
      ({ id, revision, channel, destination: target }) => ({
        id,
        revision,
        channel,
        destination: target,
      }),
    ),
  }
}

function signingKey() {
  const key = Buffer.from(
    process.env.SIGHTINGS_PUBLISHING_TOKEN_KEY ?? '',
    'base64',
  )
  if (key.length !== 32)
    throw new Error('Telegram review signing is unavailable.')
  return key
}

function callbackTag(review: Review, action: string) {
  const binding = [
    review.purpose,
    review.id,
    review.owner_id,
    review.test_mode,
    review.telegram_chat_id,
    review.telegram_user_id,
    review.telegram_message_id,
    Date.parse(review.expires_at),
    action,
    review.items.map((item) => [
      item.id,
      item.revision,
      item.channel,
      item.destination.revision,
      item.destination.accountId,
    ]),
  ]
  return createHmac('sha256', signingKey())
    .update(JSON.stringify(binding))
    .digest()
    .subarray(0, 12)
    .toString('base64url')
}

function reviewCopy(items: Item[], test: boolean) {
  const heading = test
    ? 'PRIVATE TEST · Synthetic publishing review'
    : 'Review two drafts'
  const instructions =
    'Approve both drafts saves approval only. Posting requires a separate instruction.'
  const channels = items.map((item) =>
    [
      `${item.destination.channelLabel} · ${item.destination.accountLabel}`,
      `Account ${item.destination.accountId}`,
      item.title,
      item.caption,
      item.link,
    ]
      .filter(Boolean)
      .join('\n'),
  )
  return { heading, instructions, channels }
}

function textParts(text: string) {
  const characters = Array.from(text)
  const parts: string[] = []
  for (let start = 0; start < characters.length; start += 2000)
    parts.push(characters.slice(start, start + 2000).join(''))
  return parts
}

async function findReview(db: Db, id: string) {
  const { data, error } = await db
    .from(reviews)
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error('Could not read the Telegram review.')
  return data ? reviewRow.parse(data) : null
}

export async function getPublishingTelegramReview(
  db: Db,
  ownerId: string,
  id: string,
) {
  const review = await findReview(db, id)
  if (!review || review.owner_id !== ownerId)
    throw new PublishingError('Telegram review not found.', 404)
  return receipt(review)
}

export async function requestPublishingTelegramReview(
  db: Db,
  ownerId: string,
  input: z.infer<typeof telegramReviewInput>,
) {
  signingKey()
  const { data: assignedOwner, error: ownerError } = await db.rpc(
    'publishing_telegram_owner',
  )
  if (ownerError) throw new Error('Could not verify the publishing owner.')
  if (assignedOwner !== ownerId)
    throw new PublishingError(
      'This Telegram inbox is limited to the business’s assigned publishing owner.',
      403,
    )
  const candidates = await Promise.all(
    input.drafts.map((ref) =>
      publishingApprovalSnapshot(db, ref.id, ref.revision),
    ),
  )
  const [first, second] = candidates
  if (
    first.test !== second.test ||
    first.item.channel === second.item.channel ||
    first.item.mediaKind !== 'video' ||
    second.item.mediaKind !== 'video' ||
    first.item.mediaPath !== second.item.mediaPath
  ) {
    throw new PublishingError(
      'Choose two different channel drafts of the same finished video in the same queue.',
    )
  }
  const items = candidates
    .map(({ item }) => item)
    .sort((a, b) => a.channel.localeCompare(b.channel))
  const requestKey = createHash('sha256')
    .update(
      JSON.stringify([
        purpose,
        ownerId,
        first.test,
        items.map((item) => [
          item.id,
          item.revision,
          item.destination.revision,
        ]),
      ]),
    )
    .digest('hex')
  const now = new Date()
  const { error: expirationError } = await db
    .from(reviews)
    .update({ status: 'expired', decided_at: now.toISOString() })
    .eq('request_key', requestKey)
    .in('status', activeStatuses)
    .lte('expires_at', now.toISOString())
  if (expirationError)
    throw new Error('Could not check previous Telegram reviews.')

  const previous = async () => {
    const { data, error } = await db
      .from(reviews)
      .select('*')
      .eq('request_key', requestKey)
      .order('attempt', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (error) throw new Error('Could not check previous Telegram reviews.')
    return data ? reviewRow.parse(data) : null
  }
  const existing = await previous()
  if (existing && Date.parse(existing.expires_at) > now.getTime())
    return receipt(existing)

  const owner = await verifyTelegramReviewOwner()
  const { data: created, error: createError } = await db
    .from(reviews)
    .insert({
      request_key: requestKey,
      attempt: (existing?.attempt ?? -1) + 1,
      owner_id: ownerId,
      test_mode: first.test,
      items,
      telegram_chat_id: owner.chatId,
      telegram_user_id: owner.userId,
      expires_at: new Date(now.getTime() + lifetimeMs).toISOString(),
    })
    .select('*')
    .single()
  if (createError?.code === '23505') {
    const concurrent = await previous()
    if (concurrent) return receipt(concurrent)
  }
  if (createError) throw new Error('Could not reserve the Telegram review.')
  const review = reviewRow.parse(created)

  try {
    const url = await publishingMedia(db, items[0].id, items[0].revision, false)
    const copy = reviewCopy(items, first.test)
    const caption = [copy.heading, ...copy.channels, copy.instructions].join(
      '\n\n',
    )
    let messageId = await sendTelegramReviewVideo(
      owner.chatId,
      url,
      caption.length <= 1024 ? caption : copy.heading,
    )
    if (caption.length > 1024) {
      for (const text of textParts(
        [...copy.channels, copy.instructions].join('\n\n'),
      )) {
        messageId = await sendTelegramReviewText(owner.chatId, text)
      }
    }

    const { data: bound, error: bindError } = await db
      .from(reviews)
      .update({
        status: 'pending',
        telegram_message_id: messageId,
        delivered_at: new Date().toISOString(),
      })
      .eq('id', review.id)
      .eq('status', 'sending')
      .select('*')
      .single()
    if (bindError)
      throw new Error('Could not bind the Telegram approval message.')
    const pending = reviewRow.parse(bound)
    await addTelegramReviewButtons(owner.chatId, messageId, [
      {
        text: 'Approve both drafts',
        callback_data: `${prefix}a:${pending.id}:${callbackTag(pending, 'a')}`,
      },
      {
        text: 'Skip',
        callback_data: `${prefix}d:${pending.id}:${callbackTag(pending, 'd')}`,
      },
    ])
    return receipt(pending)
  } catch {
    const { error } = await db
      .from(reviews)
      .update({
        status: 'delivery_failed',
        decided_at: new Date().toISOString(),
      })
      .eq('id', review.id)
      .in('status', activeStatuses)
    if (error)
      throw new Error('Could not record the Telegram delivery failure.')
    // Do not resend a message when the previous delivery may have succeeded.
    return receipt((await findReview(db, review.id)) ?? review)
  }
}

export async function handlePublishingTelegramCallback(
  db: Db,
  callback: {
    id: string
    data: string
    userId: number
    chatId: number
    chatType?: string
    messageId: number
    forwarded: boolean
    inaccessible: boolean
  },
) {
  if (!callback.data.startsWith(prefix)) return false
  const match = /^pr:(a|d):([0-9a-f-]{36}):([A-Za-z0-9_-]{16})$/.exec(
    callback.data,
  )
  const owner = configuredTelegramReviewOwner()
  const deny = () =>
    answerTelegramCallback(
      callback.id,
      'This approval is limited to its original private message.',
      true,
    )
  if (
    !match ||
    !owner ||
    !z.uuid().safeParse(match[2]).success ||
    callback.userId !== owner.userId ||
    callback.chatId !== owner.chatId ||
    callback.chatType !== 'private' ||
    callback.forwarded ||
    callback.inaccessible
  ) {
    await deny()
    return true
  }

  const [, action, id, supplied] = match
  const review = await findReview(db, id)
  if (
    !review ||
    review.telegram_chat_id !== callback.chatId ||
    review.telegram_user_id !== callback.userId ||
    review.telegram_message_id !== callback.messageId ||
    !timingSafeEqual(
      Buffer.from(supplied),
      Buffer.from(callbackTag(review, action)),
    )
  ) {
    await deny()
    return true
  }

  let decision = action === 'a' ? 'approve' : 'decline'
  if (
    decision === 'approve' &&
    review.status === 'pending' &&
    Date.parse(review.expires_at) > Date.now()
  ) {
    try {
      await Promise.all(
        review.items.map(({ id, revision }) =>
          publishingApprovalSnapshot(db, id, revision),
        ),
      )
    } catch (error) {
      if (
        !(error instanceof PublishingError) ||
        ![404, 409].includes(error.status)
      )
        throw error
      decision = 'stale'
    }
  }
  const { data: status, error } = await db.rpc(
    'resolve_publishing_telegram_review',
    {
      p_id: id,
      p_chat_id: callback.chatId,
      p_user_id: callback.userId,
      p_message_id: callback.messageId,
      p_callback_id: callback.id,
      p_decision: decision,
    },
  )
  if (error) throw new Error('Could not record the Telegram approval decision.')
  const replies: Record<string, string> = {
    approved: 'Both drafts approved. Nothing was scheduled or posted.',
    declined: 'Review skipped.',
    expired: 'This review expired. Ask Harry to send a fresh review.',
    stale: 'A draft or destination changed. Neither draft was approved.',
    already_handled: 'This review was already handled.',
    not_ready: 'This review is still being delivered. Try again shortly.',
    invalid: 'This approval is limited to its original private message.',
  }
  const final = [
    'approved',
    'declined',
    'expired',
    'stale',
    'already_handled',
  ].includes(status)
  await Promise.all([
    answerTelegramCallback(
      callback.id,
      replies[status] ?? 'The approval could not be verified.',
      !['approved', 'declined'].includes(status),
    ),
    final
      ? clearTelegramActionButtons({
          chatId: callback.chatId,
          messageId: callback.messageId,
        })
      : undefined,
  ])
  return true
}
