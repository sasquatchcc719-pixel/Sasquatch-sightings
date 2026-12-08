// @vitest-environment node
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { createAdminClient } from '@/supabase/server'
import {
  createThumbnailReferenceUpload,
  makeStandaloneThumbnail,
  standaloneThumbnailInput,
} from './standalone-thumbnail'

const video = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('./finished-video-frame', () => ({
  readFinishedVideoFrame: video.read,
}))

type Db = ReturnType<typeof createAdminClient>
const key = '04930d51-e1e6-4cac-8eb5-19789d57ff08'
const mp4 = `2026-12-08_${key}_Fan demonstration.mp4`
const file = {
  file_id: 'test-ref',
  download_url: 'https://files.oaiusercontent.com/safe-still.png',
}
const description = {
  headline: 'See The | New Fan',
  format: 'landscape' as const,
}
let still: Buffer
let bucket: ReturnType<typeof storageFixture>
let db: Db

function storageFixture() {
  return {
    createSignedUploadUrl: vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example.test/upload' },
    }),
    createSignedUrl: vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example.test/download' },
    }),
    upload: vi.fn().mockResolvedValue({ error: null }),
    info: vi.fn().mockResolvedValue({
      data: { contentType: 'image/jpeg', size: 100 },
    }),
    download: vi.fn(async () => ({
      data: new Blob([new Uint8Array(still)]),
    })),
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('SIGHTINGS_NANO_BANANA_API_KEY', undefined)
  still = await sharp({
    create: { width: 640, height: 360, channels: 3, background: '#5a7746' },
  })
    .png()
    .toBuffer()
  bucket = storageFixture()
  db = { storage: { from: () => bucket } } as unknown as Db
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('private standalone YouTube thumbnails', () => {
  it('uses the supplied image with Nano Banana and saves only the final preview', async () => {
    const edited = await sharp({
      create: { width: 1024, height: 576, channels: 3, background: '#9e821b' },
    })
      .jpeg()
      .toBuffer()
    vi.stubEnv('SIGHTINGS_NANO_BANANA_API_KEY', 'mock-key')
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(new Uint8Array(still)))
      .mockResolvedValueOnce(
        Response.json({
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'image',
                  mime_type: 'image/jpeg',
                  data: edited.toString('base64'),
                },
              ],
            },
          ],
        }),
      )
    vi.stubGlobal('fetch', fetch)
    const result = await makeStandaloneThumbnail(db, 'owner', {
      ...description,
      file,
      engine: 'nano-banana',
      brief: 'Make the fan stand out.',
    })
    expect(result.view).toMatchObject({
      source: 'nano-banana',
      format: 'landscape',
      expiresIn: 300,
    })
    expect(await sharp(result.jpeg).metadata()).toMatchObject({
      width: 1280,
      height: 720,
      format: 'jpeg',
    })
    expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
    const [, nano] = fetch.mock.calls[1]
    const supplied = JSON.parse(nano.body)
    expect(supplied.input[1].text).toContain('Make the fan stand out.')
    expect(supplied.input[1].text).toContain('Preserve the supplied subject')
    const reference = Buffer.from(supplied.input[0].data, 'base64')
    const pixels = await sharp(reference).stats()
    expect(pixels.channels[1].mean).toBeGreaterThan(pixels.channels[2].mean)
    expect(bucket.upload).toHaveBeenCalledOnce()
    expect(bucket.upload).toHaveBeenCalledWith(
      expect.stringMatching(
        /^thumbnail-workspace\/[a-f0-9]{64}\/output\/[a-f0-9]{64}\.jpg$/,
      ),
      result.jpeg,
      expect.objectContaining({ contentType: 'image/jpeg', upsert: false }),
    )
  })

  it('resolves private image uploads within the caller namespace', async () => {
    const upload = await createThumbnailReferenceUpload(db, 'owner')
    expect(upload.contentType).toBe('image/jpeg')
    const path = bucket.createSignedUploadUrl.mock.calls[0][0]
    still = await sharp(still).jpeg().toBuffer()
    const result = await makeStandaloneThumbnail(db, 'owner', {
      ...description,
      imageUpload: upload.key,
      engine: 'template',
    })
    expect(bucket.download).toHaveBeenCalledWith(path)
    expect(result.view.source).toBe('sightings-template')
    bucket.info.mockResolvedValueOnce({
      data: null,
      error: new Error('missing'),
    })
    await expect(
      makeStandaloneThumbnail(db, 'different-owner', {
        ...description,
        imageUpload: upload.key,
      }),
    ).rejects.toThrow('Upload the JPEG')
    expect(bucket.info.mock.lastCall?.[0]).not.toEqual(path)
    expect(bucket.download).toHaveBeenCalledOnce()
  })

  it('uses a saved MP4 by exact key and returns the frame timestamp', async () => {
    video.read.mockResolvedValue({ frame: still, at: 2.5 })
    const { view } = await makeStandaloneThumbnail(db, 'owner', {
      ...description,
      finishedVideo: mp4,
      at: 2.5,
    })
    expect(video.read).toHaveBeenCalledWith(db, mp4, 2.5)
    expect(view).toMatchObject({ frameAt: 2.5, source: 'sightings-template' })
    expect(view.note).toContain('Nano Banana is not configured')
  })

  it('rejects ambiguous inputs, outside URLs, non-images, and required AI without a key', async () => {
    expect(
      standaloneThumbnailInput.safeParse({
        ...description,
        finishedVideo: mp4,
        file,
      }).success,
    ).toBe(false)
    const fetch = vi.fn().mockResolvedValue(new Response('<svg/>'))
    vi.stubGlobal('fetch', fetch)
    await expect(
      makeStandaloneThumbnail(db, 'owner', {
        ...description,
        file: { ...file, download_url: 'https://example.test/file.jpg' },
      }),
    ).rejects.toThrow('actual ChatGPT image attachment')
    await expect(
      makeStandaloneThumbnail(db, 'owner', {
        ...description,
        file,
        engine: 'nano-banana',
      }),
    ).rejects.toThrow('unavailable')
    expect(fetch).not.toHaveBeenCalled()
    await expect(
      makeStandaloneThumbnail(db, 'owner', {
        ...description,
        file,
      }),
    ).rejects.toThrow('JPEG, PNG, or WebP')
    expect(bucket.upload).not.toHaveBeenCalled()
  })
})
