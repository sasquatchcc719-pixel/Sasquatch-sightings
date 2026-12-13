// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import {
  createFinishedVideoUpload,
  findFinishedVideo,
  importChatFinishedVideo,
  listFinishedVideoPage,
  renameFinishedVideo,
  verifyFinishedVideoUpload,
} from './finished-video'

const upload = vi.fn()
const info = vi.fn()
const createSignedUploadUrl = vi.fn()
const download = vi.fn()
const list = vi.fn()
const upsert = vi.fn()
const readTitles = vi.fn()
const db = {
  from: () => ({ upsert, select: () => ({ in: readTitles }) }),
  storage: {
    from: () => ({
      upload,
      info,
      createSignedUploadUrl,
      download: () => ({ asStream: download }),
      list,
    }),
  },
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
    data: new Blob([Buffer.alloc(bytes.length)]).stream(),
  })
  download.mockResolvedValueOnce({ data: new Blob([bytes]).stream() })
  upsert.mockResolvedValue({ error: null })
  readTitles.mockResolvedValue({ data: [] })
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

it('preserves the chosen upload name when the storage filename drops punctuation or Unicode', async () => {
  createSignedUploadUrl.mockResolvedValue({
    data: { signedUrl: 'https://example.com/upload' },
  })
  upsert.mockResolvedValue({ error: null })
  const title = 'Sasquatch’s Big Like!'
  const { key } = await createFinishedVideoUpload(db, title)

  expect(key).toMatch(/_Sasquatch s Big Like\.mp4$/)
  expect(upsert).toHaveBeenCalledWith({ video_key: key, title })
})

it('renames a legacy upload in both library views without changing its media path', async () => {
  const key = '2026-12-12_1fdb1de0-38f3-478f-8244-eee3c944539c_hf 20261212.mp4'
  const oldKey =
    '2026-12-11_1fdb1de0-38f3-478f-8244-eee3c944539c_Other video.mp4'
  const files = [key, oldKey].map((name) => ({
    name,
    id: name,
    metadata: { mimetype: 'video/mp4' },
  }))
  const title = 'Sasquatch Hits Like'
  info.mockResolvedValue({
    data: { contentType: 'video/mp4', size: bytes.length },
  })
  list.mockResolvedValue({ data: files })
  upsert.mockResolvedValue({ error: null })
  readTitles.mockResolvedValue({ data: [{ video_key: key, title }] })

  await expect(renameFinishedVideo(db, key, title)).resolves.toEqual({
    key,
    date: '2026-12-12',
    title,
  })
  expect(upsert).toHaveBeenCalledWith({ video_key: key, title })
  await expect(listFinishedVideoPage(db, 0, 2)).resolves.toEqual({
    videos: [
      { key, date: '2026-12-12', title },
      { key: oldKey, date: '2026-12-11', title: 'Other video' },
    ],
    hasMore: false,
  })
  await expect(findFinishedVideo(db, key)).resolves.toMatchObject({
    key,
    title,
    artifact: `publishing-uploads/${key}`,
  })
  expect(upload).not.toHaveBeenCalled()

  info.mockResolvedValueOnce({ error: { status: 404 } })
  await expect(renameFinishedVideo(db, oldKey, 'Missing')).resolves.toBeNull()
  expect(upsert).toHaveBeenCalledTimes(1)
})
