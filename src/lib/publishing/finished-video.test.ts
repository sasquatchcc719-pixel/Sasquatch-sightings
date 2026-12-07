// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createFinishedVideoUpload,
  importChatFinishedVideo,
  verifyFinishedVideoUpload,
} from './finished-video'

const upload = vi.fn()
const info = vi.fn()
const createSignedUploadUrl = vi.fn()
const download = vi.fn()
const db = {
  storage: { from: () => ({ upload, info, createSignedUploadUrl, download }) },
} as unknown as Parameters<typeof importChatFinishedVideo>[0]
const chatFile = 'https://files.oaiusercontent.com/sample'
const bytes = Buffer.from([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109])

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('stores the same chat file under the same immutable key on retry', async () => {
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

it('limits uploads to a fixed, non-overwritable path and verifies the exact bytes', async () => {
  const sha = createHash('sha256').update(bytes).digest('hex')
  createSignedUploadUrl.mockResolvedValue({
    data: { signedUrl: 'https://example.com/upload' },
  })
  info.mockResolvedValue({
    data: { contentType: 'video/mp4', size: bytes.length },
  })
  download.mockResolvedValueOnce({
    data: new Blob([Buffer.alloc(bytes.length)]),
  })
  download.mockResolvedValueOnce({ data: new Blob([bytes]) })
  const target = await createFinishedVideoUpload(db, 'Why Two Heads?', sha)

  expect(createSignedUploadUrl).toHaveBeenCalledWith(
    'publishing-uploads/' + target.key,
    { upsert: false },
  )
  await expect(verifyFinishedVideoUpload(db, target.key, sha)).rejects.toThrow(
    'differs',
  )
  await expect(
    verifyFinishedVideoUpload(db, target.key, sha),
  ).resolves.toMatchObject({ key: target.key })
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
