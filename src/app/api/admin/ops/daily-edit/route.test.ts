import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditRow } from '@/lib/daily-edit/store'

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  cleared: vi.fn(),
  sign: vi.fn(),
  music: vi.fn(),
}))

vi.mock('@/lib/daily-edit/music', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/daily-edit/music')>()),
  loadMusicLibrary: mocks.music,
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ createSignedUrl: mocks.sign }) },
  }),
}))
vi.mock('@/lib/daily-edit/store', () => ({
  getSelectedEdit: mocks.get,
  updateDailyEdit: mocks.update,
  editSourcesStillCleared: mocks.cleared,
  editStorageKey: () => '2026-12-03',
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
  mocks.music.mockResolvedValue([])
  mocks.update.mockResolvedValue(row)
  mocks.cleared.mockResolvedValue(true)
  mocks.sign.mockResolvedValue({
    data: { signedUrl: 'https://private.example.test/video' },
    error: null,
  })
})

describe('daily edit approval boundary', () => {
  it('returns active music previews with seasonal labels and keeps storage paths private', async () => {
    mocks.music.mockResolvedValueOnce([
      {
        active: true,
        id: 'little-bells',
        title: 'Little Bells',
        description: 'Holiday music',
        months: [12],
        path: 'private.mp3',
      },
      {
        active: false,
        id: 'archived',
        description: 'Archived',
        path: 'archived.mp3',
      },
    ])
    const result = await GET(new NextRequest(`${path}&music-library=1`))
    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('private, no-store')
    expect(await result.json()).toEqual({
      tracks: [
        {
          id: 'little-bells',
          title: 'Little Bells',
          description: 'Holiday music',
          months: [12],
        },
      ],
    })
  })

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

  it('only signs thumbnails for the cleared current cut that produced them', async () => {
    const strip = new NextRequest(`${path}&media=${revision}&strip=1`)
    expect((await GET(strip)).status).toBe(404)
    mocks.get.mockResolvedValue({
      ...row,
      plan: { decision: 'video', hasThumbnails: true },
    })
    expect((await GET(strip)).status).toBe(307)
    expect(mocks.sign).toHaveBeenLastCalledWith(
      'private.mp4.shots.jpg',
      60,
      undefined,
    )
    mocks.cleared.mockResolvedValue(false)
    expect((await GET(strip)).status).toBe(404)
    expect(mocks.sign).toHaveBeenCalledTimes(1)
  })

  it('only opens YouTube covers for the cleared revision and exports after approval', async () => {
    const plan = { decision: 'video', hasYouTubeCovers: true }
    const landscape = `${path}&media=${revision}&thumbnail=landscape`
    const short = `${path}&media=${revision}&thumbnail=short`
    const request = (url: string) => GET(new NextRequest(url))

    expect((await request(landscape)).status).toBe(404)
    mocks.get.mockResolvedValue({ ...row, plan })
    expect(
      (await request(`${path}&media=older&thumbnail=landscape`)).status,
    ).toBe(404)
    expect(
      (await request(`${path}&media=${revision}&thumbnail=unrecognized`))
        .status,
    ).toBe(400)
    expect((await request(`${short}&download=1`)).status).toBe(404)
    expect(mocks.sign).not.toHaveBeenCalled()

    expect((await request(landscape)).status).toBe(307)
    expect(mocks.sign).toHaveBeenLastCalledWith(
      'private.mp4.youtube-landscape.jpg',
      60,
      undefined,
    )
    mocks.get.mockResolvedValue({ ...row, plan, status: 'approved' })
    expect((await request(`${short}&download=1`)).status).toBe(307)
    expect(mocks.sign).toHaveBeenLastCalledWith(
      'private.mp4.youtube-short.jpg',
      60,
      { download: 'sasquatch-2026-12-03-youtube-short.jpg' },
    )

    mocks.cleared.mockResolvedValue(false)
    expect((await request(landscape)).status).toBe(404)
    mocks.access.mockRejectedValue(new Error('Not authorized'))
    expect((await request(landscape)).status).toBe(403)
    expect(mocks.sign).toHaveBeenCalledTimes(2)
  })

  it('withdraws preview and approved download when the source is no longer cleared', async () => {
    mocks.get.mockResolvedValue({ ...row, status: 'approved' })
    mocks.cleared.mockResolvedValue(false)
    expect((await GET(media(false))).status).toBe(404)
    expect((await GET(media(true))).status).toBe(404)
    expect(mocks.sign).not.toHaveBeenCalled()
  })

  it('signs only the saved narration for the current cleared draft', async () => {
    const voiceover = new NextRequest(`${path}&media=${revision}&voiceover=1`)
    expect((await GET(voiceover)).status).toBe(404)
    const take = {
      revision,
      id: '8ac49f93-c56e-419a-b549-e02803dda44c',
      duration: 2.5,
    }
    mocks.get.mockResolvedValue({
      ...row,
      plan: { decision: 'video', voiceover: { take } },
    })
    expect((await GET(voiceover)).status).toBe(307)
    expect(mocks.sign).toHaveBeenCalledWith(
      `narration/2026-12-03/${take.revision}/${take.id}.mp3`,
      60,
    )
    mocks.cleared.mockResolvedValue(false)
    expect((await GET(voiceover)).status).toBe(404)
    expect(mocks.sign).toHaveBeenCalledTimes(1)
  })

  it('reuses the narration when moving it and requests a new take when the voice changes', async () => {
    const take = {
      revision,
      id: '8ac49f93-c56e-419a-b549-e02803dda44c',
      duration: 3,
    }
    const voiceover = {
      script: 'Watch the first pass.',
      voice: 'meridian',
      at: 1,
    }
    const plan = {
      decision: 'video',
      layout: 'full',
      hook: 'Hook',
      takeaway: 'Takeaway',
      caption: 'Caption',
      reason: 'Job footage.',
      track: null,
      shots: [{ asset: 0, start: 0, end: 8 }],
      voiceover: { ...voiceover, take },
    }
    mocks.get.mockResolvedValue({
      ...row,
      plan,
      posts: {},
      service_date: '2026-12-03',
    })
    const edit = (newVoiceover: object | null) =>
      POST(
        command('rerender', {
          layout: 'full',
          removeMusic: true,
          voiceover: newVoiceover,
        }),
      )
    expect((await edit({ ...voiceover, at: 6 })).status).toBe(400)
    expect((await edit({ ...voiceover, at: 2 })).status).toBe(202)
    expect(mocks.update.mock.lastCall?.[2].plan.voiceover).toEqual({
      ...voiceover,
      at: 2,
      take,
    })
    expect((await edit({ ...voiceover, voice: 'cedar' })).status).toBe(202)
    expect(mocks.update.mock.lastCall?.[2].plan.voiceover).toEqual({
      ...voiceover,
      voice: 'cedar',
    })
    expect((await edit(null)).status).toBe(202)
    expect(mocks.update.mock.lastCall?.[2].plan.voiceover).toBeNull()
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
        plan: expect.objectContaining({
          ...plan,
          layout: 'framed',
          frames: [{ at: 2.2, layout: 'caption' }],
          dissolves: [2.2],
          undo: expect.objectContaining({ artifact: row.artifact, plan }),
        }),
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
        plan: expect.objectContaining({
          ...plan,
          ...story,
          frames: [],
          dissolves: [],
        }),
      }),
    )
  })

  it('saves a transition at a new split and an explicitly selected soundtrack', async () => {
    const plan = {
      decision: 'video',
      layout: 'full',
      hook: 'Brush before rinsing?',
      takeaway: 'Watch the brush.',
      caption: 'Real job footage.',
      reason: 'Real job footage.',
      track: 'first-track',
      musicStart: 5,
      shots: [{ asset: 0, start: 12, end: 18 }],
    }
    mocks.get.mockResolvedValue({ ...row, plan, posts: {} })
    mocks.music.mockResolvedValue([
      { id: 'second-track', active: true, durationSeconds: 20 },
      { id: 'inactive-track', active: false, durationSeconds: 20 },
    ])
    const input = {
      layout: 'full',
      removeMusic: false,
      musicTrack: 'second-track',
      shots: [
        { clip: 1, start: 12, end: 14 },
        { clip: 1, start: 15, end: 18 },
      ],
      timelineDissolves: [2],
    }

    expect(
      (await POST(command('rerender', { ...input, timelineDissolves: [3] })))
        .status,
    ).toBe(400)
    expect(
      (
        await POST(
          command('rerender', { ...input, musicTrack: 'inactive-track' }),
        )
      ).status,
    ).toBe(400)
    expect(mocks.update).not.toHaveBeenCalled()
    expect((await POST(command('rerender', input))).status).toBe(202)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        remove_music: false,
        plan: expect.objectContaining({
          track: 'second-track',
          musicStart: 0,
          dissolves: [2],
          undo: expect.objectContaining({
            plan: expect.objectContaining({
              track: 'first-track',
              musicStart: 5,
            }),
          }),
        }),
      }),
    )
  })

  it('allows an extension only up to the known length of a cleared source', async () => {
    const plan = {
      decision: 'video',
      layout: 'full',
      hook: 'Brush before rinsing?',
      takeaway: 'Watch the brush.',
      caption: 'Real job footage.',
      reason: 'Real job footage.',
      track: null,
      shots: [{ asset: 0, start: 12, end: 18 }],
    }
    mocks.get.mockResolvedValue({
      ...row,
      plan,
      posts: {},
      sources: [{ duration: 21 }],
    })
    const input = {
      layout: 'full',
      removeMusic: true,
      shots: [{ clip: 1, start: 12, end: 22 }],
    }
    expect((await POST(command('rerender', input))).status).toBe(400)
    expect(mocks.update).not.toHaveBeenCalled()
    expect(
      (
        await POST(
          command('rerender', {
            ...input,
            shots: [{ clip: 1, start: 11, end: 21 }],
          }),
        )
      ).status,
    ).toBe(202)
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        plan: expect.objectContaining({
          shots: [{ asset: 0, start: 11, end: 21 }],
          change: { at: 0, summary: 'Extended 4.00s' },
        }),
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

  it('restores a failed or saved edit with its original source order and private artifact', async () => {
    const previous = {
      decision: 'video',
      layout: 'full',
      hook: 'Hook',
      takeaway: 'Takeaway',
      caption: 'Caption',
      track: null,
      reason: 'Real footage',
      shots: [{ asset: 1, start: 1, end: 7 }],
    }
    const sources = ['earlier.mp4', 'selected.mp4'].map((file) => ({
      file,
      kind: 'video',
      appointmentId: 'previous-appointment',
      permissionAt: '2026-12-03T17:00:00Z',
    }))
    const draft = {
      ...row,
      status: 'failed',
      posts: {},
      service_date: '2026-12-03',
      plan: {
        ...previous,
        change: { summary: 'Split footage', at: 2 },
        undo: {
          plan: previous,
          sources,
          artifact: 'original.mp4',
          removeMusic: true,
          musicSlot: 3,
          hasThumbnails: true,
          hasYouTubeCovers: true,
        },
      },
    }
    mocks.get.mockResolvedValueOnce({ ...draft, status: 'approved' })
    expect((await POST(command('undo'))).status).toBe(409)
    mocks.get.mockResolvedValue(draft)
    mocks.cleared.mockResolvedValueOnce(false)
    expect((await POST(command('undo'))).status).toBe(409)
    expect(mocks.update).not.toHaveBeenCalled()
    mocks.update.mockImplementation(async (_db, _row, patch) => patch)
    const response = await POST(command('undo'))
    expect(response.status).toBe(200)
    const restored = await response.json()
    expect(restored.revision).not.toBe(revision)
    expect(restored.change).toEqual({
      summary: 'Restored the previous cut',
      at: 2,
    })
    expect(mocks.cleared).toHaveBeenLastCalledWith(
      expect.anything(),
      draft,
      sources,
    )
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      draft,
      expect.objectContaining({
        artifact: 'original.mp4',
        sources,
        remove_music: true,
        music_slot: 3,
        approved_at: null,
        approved_by: null,
        status: 'review',
        plan: {
          ...previous,
          change: restored.change,
          hasThumbnails: true,
          hasYouTubeCovers: true,
        },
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
