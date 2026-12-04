import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditRow } from '@/lib/daily-edit/store'

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  cleared: vi.fn(),
  sign: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ createSignedUrl: mocks.sign }) },
  }),
}))
vi.mock('@/lib/daily-edit/store', () => ({
  getDailyEdit: mocks.get,
  updateDailyEdit: mocks.update,
  sourcesStillCleared: mocks.cleared,
}))

import { GET, POST } from './route'

const revision = '2377fb60-3bc0-48f6-b86d-0243bea1a6e8'
const path = 'http://localhost/api/admin/ops/daily-edit?date=2026-12-03'
const row: Pick<
  EditRow,
  'revision' | 'status' | 'artifact' | 'plan' | 'sources'
> = {
  revision,
  status: 'review',
  artifact: 'private.mp4',
  plan: null,
  sources: [],
}

function command(action: string, rest = {}) {
  return new NextRequest(path, {
    method: 'POST',
    body: JSON.stringify({ action, revision, ...rest }),
  })
}
function media(download: boolean) {
  return new NextRequest(
    `${path}&media=${revision}${download ? '&download=1' : ''}`,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.access.mockResolvedValue({ role: 'owner', id: 'owner-id' })
  mocks.get.mockResolvedValue(row)
  mocks.update.mockResolvedValue(row)
  mocks.cleared.mockResolvedValue(true)
  mocks.sign.mockResolvedValue({
    data: { signedUrl: 'https://private.example.test/video' },
    error: null,
  })
})

describe('daily edit approval boundary', () => {
  it('uses a short private preview and only allows download after approval', async () => {
    expect((await GET(media(false))).status).toBe(307)
    expect(mocks.sign).toHaveBeenCalledWith(row.artifact, 60, undefined)
    expect((await GET(media(true))).status).toBe(404)
    mocks.get.mockResolvedValue({ ...row, status: 'approved' })
    expect((await GET(media(true))).status).toBe(307)
  })

  it('uses the same private access checks for a draft video poster', async () => {
    const poster = new NextRequest(`${path}&media=${revision}&poster=1`)
    expect((await GET(poster)).status).toBe(307)
    expect(mocks.sign).toHaveBeenCalledWith(
      'private.mp4.poster.jpg',
      60,
      undefined,
    )

    mocks.cleared.mockResolvedValue(false)
    expect((await GET(poster)).status).toBe(404)
    expect(mocks.sign).toHaveBeenCalledTimes(1)
  })

  it('withdraws preview and approved download when the source is no longer cleared', async () => {
    mocks.get.mockResolvedValue({ ...row, status: 'approved' })
    mocks.cleared.mockResolvedValue(false)
    expect((await GET(media(false))).status).toBe(404)
    expect((await GET(media(true))).status).toBe(404)
    expect(mocks.sign).not.toHaveBeenCalled()
  })

  it('queues framing and transition changes and keeps the original shots and words', async () => {
    const plan = {
      decision: 'video',
      layout: 'full',
      hook: 'Dark grout or dirt?',
      takeaway: 'Dark grout can hold soil.',
      caption: 'Watch the real work.',
      track: 'real-track',
      shots: [{ asset: 0, start: 20, end: 27.1 }],
      reason: 'Real job footage.',
    }
    mocks.get.mockResolvedValue({
      ...row,
      plan,
      posts: {},
      service_date: '2026-12-03',
    })
    expect(
      (
        await POST(
          command('rerender', {
            layout: 'framed',
            frames: [{ at: 2.2, layout: 'caption' }],
            dissolves: [2.2],
            removeMusic: false,
          }),
        )
      ).status,
    ).toBe(202)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        status: 'queued',
        artifact: null,
        revision: expect.not.stringMatching(revision),
        plan: {
          ...plan,
          layout: 'framed',
          frames: [{ at: 2.2, layout: 'caption' }],
          dissolves: [2.2],
        },
      }),
    )
    expect(
      (
        await POST(
          command('rerender', {
            layout: 'framed',
            frames: [{ at: 9, layout: 'caption' }],
            removeMusic: false,
          }),
        )
      ).status,
    ).toBe(400)

    const story = { hook: 'An old cabin, one last clean.' }
    expect(
      (
        await POST(
          command('rerender', {
            layout: plan.layout,
            removeMusic: false,
            story,
          }),
        )
      ).status,
    ).toBe(202)
    expect(mocks.update).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        plan: { ...plan, ...story, frames: [], dissolves: [] },
      }),
    )
  })

  it('lets an editor hold an unapproved draft with identifying details', async () => {
    mocks.access.mockResolvedValue({ role: 'marketing', id: 'editor-id' })
    expect((await POST(command('hold'))).status).toBe(200)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      row,
      expect.objectContaining({
        status: 'held',
      }),
    )
    mocks.get.mockResolvedValue({ ...row, status: 'held' })
    expect((await GET(media(false))).status).toBe(404)
  })

  it('queues a limited shot revision and rejects stale or extended edits', async () => {
    const plan = {
      decision: 'video',
      layout: 'full',
      hook: 'Brush before rinsing?',
      takeaway: 'The brush works the spray into the carpet.',
      caption: 'Watch the real work.',
      track: null,
      reason: 'Real job footage.',
      shots: [
        { asset: 0, start: 12, end: 17 },
        { asset: 1, start: 4, end: 8 },
      ],
      timedText: [{ start: 6, end: 8, text: 'Watch the brush.' }],
    }
    mocks.get.mockResolvedValue({
      ...row,
      plan,
      posts: {},
      service_date: '2026-12-03',
    })
    const input = {
      layout: plan.layout,
      removeMusic: true,
      shots: [
        { clip: 2, start: 5, end: 8 },
        { clip: 1, start: 12, end: 17 },
      ],
    }
    expect(
      (
        await POST(
          command('rerender', {
            ...input,
            revision: 'c5faa20a-1b60-40ae-9f17-bb02714f7639',
          }),
        )
      ).status,
    ).toBe(409)
    expect(
      (
        await POST(
          command('rerender', {
            ...input,
            shots: [{ clip: 2, start: 3, end: 8 }, input.shots[1]],
          }),
        )
      ).status,
    ).toBe(400)
    expect(mocks.update).not.toHaveBeenCalled()
    expect((await POST(command('rerender', input))).status).toBe(202)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        status: 'queued',
        approved_at: null,
        plan: expect.objectContaining({
          shots: [
            { asset: 1, start: 5, end: 8 },
            { asset: 0, start: 12, end: 17 },
          ],
          timedText: [{ start: 0, end: 2, text: 'Watch the brush.' }],
        }),
      }),
    )
  })

  it('only approves the exact current revision with an owner privacy check', async () => {
    expect((await POST(command('approve'))).status).toBe(400)
    expect(
      (
        await POST(
          command('approve', {
            revision: 'c5faa20a-1b60-40ae-9f17-bb02714f7639',
            privacyReviewed: true,
          }),
        )
      ).status,
    ).toBe(409)
    mocks.access.mockResolvedValueOnce({ role: 'marketing', id: 'editor-id' })
    expect(
      (await POST(command('approve', { privacyReviewed: true }))).status,
    ).toBe(403)
    expect(mocks.update).not.toHaveBeenCalled()
    expect(
      (await POST(command('approve', { privacyReviewed: true }))).status,
    ).toBe(200)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      row,
      expect.objectContaining({
        status: 'approved',
        approved_by: 'owner-id',
      }),
    )
  })

  it('accepts organic results only for a matching approved post and platform', async () => {
    const post = {
      channel: 'facebook',
      url: 'https://www.facebook.com/reel/123',
      inquiries: 2,
      booked: 1,
      referrals: 1,
    }
    expect((await POST(command('record-post', post))).status).toBe(409)
    mocks.get.mockResolvedValue({ ...row, status: 'approved', posts: {} })
    expect(
      (
        await POST(
          command('record-post', { ...post, url: 'https://example.test/post' }),
        )
      ).status,
    ).toBe(400)
    expect((await POST(command('record-post', post))).status).toBe(200)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      {
        posts: {
          facebook: { url: post.url, inquiries: 2, booked: 1, referrals: 1 },
        },
      },
    )
  })
})
