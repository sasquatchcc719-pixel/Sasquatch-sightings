// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPublishingTelegramReview,
  handlePublishingTelegramCallback,
  requestPublishingTelegramReview,
} from './telegram-review'

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(),
  media: vi.fn(),
  video: vi.fn(),
  text: vi.fn(),
  buttons: vi.fn(),
  verify: vi.fn(),
  owner: vi.fn(),
  answer: vi.fn(),
  clear: vi.fn(),
}))
vi.mock('./queue', () => ({
  publishingApprovalSnapshot: mocks.snapshot,
  publishingMedia: mocks.media,
  PublishingError: class extends Error {
    constructor(
      message: string,
      readonly status = 400,
    ) {
      super(message)
    }
  },
}))
vi.mock('./telegram-delivery', () => ({
  verifyTelegramReviewOwner: mocks.verify,
  configuredTelegramReviewOwner: mocks.owner,
  sendTelegramReviewVideo: mocks.video,
  sendTelegramReviewText: mocks.text,
  addTelegramReviewButtons: mocks.buttons,
}))
vi.mock('@/lib/telegram', () => ({
  answerTelegramCallback: mocks.answer,
  clearTelegramActionButtons: mocks.clear,
}))

const ownerId = 'cd13c03a-5b61-4728-b183-6c8c7aaf2250'
const reviewId = 'd37a7fcd-a515-4c89-87ad-ad1eb391520c'
const fb = {
  id: '33e56ca1-7fda-4be3-ba57-e5f2853a3954',
  revision: '4eb9ea20-1e80-4eb6-a2f6-f4467b39e154',
}
const ig = {
  id: 'f4ca6acf-e785-4fca-8ad8-61934f33f326',
  revision: 'a621914a-bbb5-46e6-a4f4-400723a74f70',
}
const owner = { userId: 321, chatId: 321 }
const draftInput = { drafts: [fb, ig] }

function fixture() {
  let row: Record<string, unknown> | null = null
  let rpcDecision = 'approved'
  const rpc = vi.fn(async (name: string) => ({
    data: name === 'publishing_telegram_owner' ? ownerId : rpcDecision,
    error: null,
  }))
  const table = {
    select: vi.fn(() => {
      const q = {
        eq: vi.fn(() => q),
        gt: vi.fn(() => q),
        order: vi.fn(() => q),
        limit: vi.fn(() => q),
        maybeSingle: async () => ({ data: row, error: null }),
      }
      return q
    }),
    insert: vi.fn((data: object) => {
      row = {
        ...data,
        id: reviewId,
        purpose: 'approve_publishing_drafts',
        status: 'sending',
        delivered_at: null,
        decided_at: null,
        telegram_message_id: null,
      }
      return {
        select: () => ({ single: async () => ({ data: row, error: null }) }),
      }
    }),
    update: vi.fn((patch: Record<string, unknown>) => {
      const q = {
        eq: vi.fn(() => q),
        in: vi.fn(() => q),
        lte: async () => ({ error: null }),
        select: () => ({
          single: async () => {
            row = { ...row, ...patch }
            return { data: row, error: null }
          },
        }),
      }
      return q
    }),
  }
  const db = { from: () => table, rpc } as unknown as Parameters<
    typeof requestPublishingTelegramReview
  >[0]
  return {
    db,
    rpc,
    table,
    setDecision: (next: string) => {
      rpcDecision = next
    },
  }
}

beforeEach(() => {
  vi.stubEnv(
    'SIGHTINGS_PUBLISHING_TOKEN_KEY',
    Buffer.alloc(32, 7).toString('base64'),
  )
  mocks.owner.mockReturnValue(owner)
  mocks.verify.mockResolvedValue(owner)
  mocks.video.mockResolvedValue(73)
  mocks.media.mockResolvedValue('https://storage.example.test/privately-signed')
  mocks.snapshot.mockImplementation(async (_db, id: string) => {
    const facebook = id === fb.id
    const channel = facebook ? 'Facebook' : 'Instagram'
    return {
      test: true,
      item: {
        ...(facebook ? fb : ig),
        channel: channel.toLowerCase(),
        destination: {
          mode: 'mock',
          channelLabel: channel,
          accountLabel: `Mock ${channel}`,
          accountId: `mock-${channel}`,
          revision: fb.revision,
          composerUrl: 'https://sightings.example.test',
        },
        mediaPath: 'publishing-mock/sample.mp4',
        mediaKind: 'video',
        title: '',
        caption: `Exact ${channel} copy.`,
        link: null,
      },
    }
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('private Telegram publishing review', () => {
  it('sends the synthetic clip once with both exact captions, and reuses a repeated request', async () => {
    const { db, table } = fixture()
    const review = await requestPublishingTelegramReview(
      db,
      ownerId,
      draftInput,
    )
    expect(review).toMatchObject({
      id: reviewId,
      status: 'pending',
      test: true,
    })
    expect(mocks.video).toHaveBeenCalledWith(
      owner.chatId,
      'https://storage.example.test/privately-signed',
      expect.stringMatching(
        /Mock Facebook[\s\S]*Exact Facebook copy\.[\s\S]*Mock Instagram[\s\S]*Exact Instagram copy\./,
      ),
    )
    expect(
      mocks.buttons.mock.calls[0][2].map(({ text }: { text: string }) => text),
    ).toEqual(['Approve both drafts', 'Skip'])
    expect(JSON.stringify(review)).not.toContain('privately-signed')
    await expect(
      requestPublishingTelegramReview(db, ownerId, { drafts: [ig, fb] }),
    ).resolves.toEqual(review)
    expect(table.insert).toHaveBeenCalledTimes(1)
    expect(mocks.video).toHaveBeenCalledTimes(1)
    await expect(
      getPublishingTelegramReview(db, fb.id, reviewId),
    ).rejects.toThrow('not found')
  })

  it('only submits a signed click from the original private owner message and handles replay', async () => {
    const { db, rpc, setDecision } = fixture()
    await requestPublishingTelegramReview(db, ownerId, draftInput)
    const buttons = mocks.buttons.mock.calls[0][2]
    const callback = {
      id: 'mock-callback',
      data: buttons[0].callback_data,
      userId: owner.userId,
      chatId: owner.chatId,
      chatType: 'private',
      messageId: 73,
      forwarded: false,
      inaccessible: false,
    }
    rpc.mockClear()
    for (const variant of [
      { forwarded: true },
      { inaccessible: true },
      { userId: 322 },
      { messageId: 74 },
      { chatType: 'group' },
      { data: callback.data.replace('pr:a:', 'pr:d:') },
    ])
      await handlePublishingTelegramCallback(db, { ...callback, ...variant })
    expect(rpc).not.toHaveBeenCalled()
    await handlePublishingTelegramCallback(db, callback)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('resolve_publishing_telegram_review', {
      p_id: reviewId,
      p_chat_id: 321,
      p_user_id: 321,
      p_message_id: 73,
      p_callback_id: 'mock-callback',
      p_decision: 'approve',
    })
    expect(mocks.clear).toHaveBeenCalledWith({ chatId: 321, messageId: 73 })
    setDecision('already_handled')
    await handlePublishingTelegramCallback(db, callback)
    expect(mocks.answer).toHaveBeenLastCalledWith(
      'mock-callback',
      'This review was already handled.',
      true,
    )
  })

  it('never sends a review on behalf of an unassigned Sightings owner', async () => {
    const { db } = fixture()
    await expect(
      requestPublishingTelegramReview(db, fb.id, draftInput),
    ).rejects.toThrow('assigned publishing owner')
    expect(mocks.verify).not.toHaveBeenCalled()
    expect(mocks.video).not.toHaveBeenCalled()
  })
})
