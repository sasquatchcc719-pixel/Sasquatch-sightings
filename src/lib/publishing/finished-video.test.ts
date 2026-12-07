// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { importChatFinishedVideo } from './finished-video'

const upload = vi.fn()
const info = vi.fn()
const db = {
  storage: { from: () => ({ upload, info }) },
} as unknown as Parameters<typeof importChatFinishedVideo>[0]
const chatFile = 'https://files.oaiusercontent.com/sample'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('stores the same chat file under the same immutable key on retry', async () => {
  const bytes = Buffer.from([
    0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109,
  ])
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(bytes))),
  )
  upload
    .mockResolvedValueOnce({ error: null })
    .mockResolvedValueOnce({ error: { status: 409 } })
  info.mockResolvedValue({
    data: { contentType: 'video/mp4', size: bytes.length },
  })
  const video = await importChatFinishedVideo(db, chatFile, 'Why Two Heads?')
  await expect(
    importChatFinishedVideo(db, chatFile, 'Why Two Heads?'),
  ).resolves.toEqual(video)
  expect(upload).toHaveBeenCalledWith(
    'publishing-uploads/' + video.key,
    bytes,
    {
      contentType: 'video/mp4',
      cacheControl: '0',
      upsert: false,
    },
  )
})

it('rejects non-file links before opening a network connection and rejects non-MP4 replies', async () => {
  const fetch = vi.fn(() =>
    Promise.resolve(new Response('This is not an MP4 file')),
  )
  vi.stubGlobal('fetch', fetch)
  await expect(
    importChatFinishedVideo(db, 'https://chatgpt.com/library', 'title'),
  ).rejects.toThrow('file attachment')
  expect(fetch).not.toHaveBeenCalled()
  await expect(importChatFinishedVideo(db, chatFile, 'title')).rejects.toThrow(
    'finished MP4',
  )
  expect(upload).not.toHaveBeenCalled()
})
