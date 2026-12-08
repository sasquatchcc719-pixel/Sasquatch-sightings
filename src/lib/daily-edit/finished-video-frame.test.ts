import { afterEach, expect, it, vi } from 'vitest'
import type { createAdminClient } from '@/supabase/server'
import { readFinishedVideoFrame } from './finished-video-frame'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  run: vi.fn(),
  stop: vi.fn(),
  read: vi.fn(),
  source: vi.fn(),
}))
vi.mock('@vercel/sandbox', () => ({ Sandbox: { create: mocks.create } }))
vi.mock('@/lib/publishing/finished-video', () => ({
  finishedVideoSource: mocks.source,
}))
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

const key = '2026-12-08_04930d51-e1e6-4cac-8eb5-19789d57ff08_Fan.mp4'
const digest = `sightings-daily-edit@sha256:${'a'.repeat(64)}`
function setup(signedUrl: string) {
  vi.stubEnv('SIGHTINGS_EDIT_RENDER_IMAGE', digest)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://storage.example.test')
  mocks.source.mockResolvedValue({ artifact: `publishing-uploads/${key}` })
  mocks.create.mockResolvedValue({
    runCommand: mocks.run,
    readFileToBuffer: mocks.read,
    stop: mocks.stop,
  })
  const sign = vi.fn().mockResolvedValue({ data: { signedUrl } })
  const db = {
    storage: { from: () => ({ createSignedUrl: sign }) },
  } as unknown as ReturnType<typeof createAdminClient>
  return { db, sign }
}

it('downloads the exact saved video in the isolated worker and closes it', async () => {
  const signed =
    'https://storage.example.test/storage/v1/object/sign/source?token=mock'
  const { db, sign } = setup(signed)
  mocks.run.mockResolvedValue({ exitCode: 0, stdout: async () => '2.5' })
  mocks.read.mockResolvedValue(Buffer.from('fake JPEG'))
  expect(await readFinishedVideoFrame(db, key, 2.5)).toEqual({
    frame: Buffer.from('fake JPEG'),
    at: 2.5,
  })
  expect(sign).toHaveBeenCalledWith(`publishing-uploads/${key}`, 90)
  expect(mocks.create).toHaveBeenCalledWith(
    expect.objectContaining({
      image: digest,
      persistent: false,
      networkPolicy: { allow: ['storage.example.test'] },
    }),
  )
  expect(mocks.run.mock.lastCall?.[0].args.slice(-2)).toEqual([signed, '2.5'])
  expect(mocks.stop).toHaveBeenCalledOnce()
})

it('blocks unexpected storage hosts and closes workers on invalid timestamps', async () => {
  const outside = setup('https://outside.example.test/file')
  await expect(readFinishedVideoFrame(outside.db, key)).rejects.toThrow(
    'private MP4',
  )
  expect(mocks.create).not.toHaveBeenCalled()
  const { db } = setup('https://storage.example.test/signed-video')
  mocks.run.mockResolvedValue({ exitCode: 2 })
  await expect(readFinishedVideoFrame(db, key, 44)).rejects.toThrow(
    'timestamp inside',
  )
  expect(mocks.stop).toHaveBeenCalledOnce()
})
