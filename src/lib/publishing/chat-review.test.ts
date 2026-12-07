// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  approveFromChatReview,
  prepareChatPublishingReview,
} from './chat-review'

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  sign: vi.fn(),
  approve: vi.fn(),
}))
vi.mock('./queue', () => ({
  getPublishingDraft: mocks.get,
  publishingMedia: mocks.sign,
  approvePublishingDraft: mocks.approve,
  PublishingError: Error,
}))

const db = {} as Parameters<typeof prepareChatPublishingReview>[0]
const ref = {
  id: '0de2136f-7e8c-4dce-88a9-982f64fef079',
  revision: 'cb4e9434-dc98-466e-998d-ed8de19c1187',
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('approval from the private review card', () => {
  it('binds approval to the owner and exact revision before changing status', async () => {
    vi.stubEnv(
      'SIGHTINGS_PUBLISHING_TOKEN_KEY',
      Buffer.alloc(32, 7).toString('base64'),
    )
    mocks.get.mockResolvedValue({ ...ref, status: 'draft', destination: {} })
    mocks.sign.mockResolvedValue('https://example.com/private-video')
    mocks.approve.mockResolvedValue({ status: 'approved' })
    const [{ approval }] = await prepareChatPublishingReview(db, 'owner', [ref])

    await expect(
      approveFromChatReview(db, 'different-owner', ref, approval),
    ).rejects.toThrow('exact draft')
    await expect(
      approveFromChatReview(
        db,
        'owner',
        { ...ref, revision: ref.id },
        approval,
      ),
    ).rejects.toThrow('exact draft')
    await expect(
      approveFromChatReview(
        db,
        'owner',
        ref,
        '1000000000.' + approval.split('.')[1],
      ),
    ).rejects.toThrow('expired')
    expect(mocks.approve).not.toHaveBeenCalled()

    await expect(
      approveFromChatReview(db, 'owner', ref, approval),
    ).resolves.toEqual({ status: 'approved' })
    expect(mocks.approve).toHaveBeenCalledWith(
      db,
      ref.id,
      ref.revision,
      'owner',
    )
  })
})
