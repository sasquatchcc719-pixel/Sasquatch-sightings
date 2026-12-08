import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  next: vi.fn(),
  create: vi.fn(),
  run: vi.fn(),
  stop: vi.fn(),
}))

vi.mock('@vercel/sandbox', () => ({ Sandbox: { create: mocks.create } }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        in: () => ({
          order: () => ({
            limit: () => ({ maybeSingle: mocks.next }),
          }),
        }),
      }),
    }),
  }),
}))

import { GET } from './route'

const image = `test-worker@sha256:${'a'.repeat(64)}`
const request = (token = 'cron-test') =>
  new Request('https://example.com/api/cron/daily-edit', {
    headers: { authorization: `Bearer ${token}` },
  })

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CRON_SECRET', 'cron-test')
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('SIGHTINGS_EDIT_RENDER_IMAGE', image)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://database.example.com')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-test')
  vi.stubEnv('OPENAI_API_KEY', 'openai-test')
  vi.stubEnv('SIGHTINGS_NANO_BANANA_API_KEY', undefined)
  mocks.create.mockResolvedValue({ runCommand: mocks.run, stop: mocks.stop })
  mocks.run.mockResolvedValue({ exitCode: 0 })
})

afterEach(() => vi.unstubAllEnvs())

describe('on-demand daily edits', () => {
  it('checks production cron authorization before reading the queue', async () => {
    expect((await GET(request('invalid'))).status).toBe(401)
    vi.stubEnv('VERCEL_ENV', 'preview')
    expect((await GET(request())).status).toBe(401)
    expect(mocks.next).not.toHaveBeenCalled()
  })

  it('keeps the sandbox off while idle or while another worker has a live claim', async () => {
    mocks.next.mockResolvedValueOnce({ data: null, error: null })
    expect(await (await GET(request())).json()).toEqual({ status: 'idle' })
    mocks.next.mockResolvedValueOnce({
      data: { claim_expires_at: new Date(Date.now() + 60_000).toISOString() },
      error: null,
    })
    expect(await (await GET(request())).json()).toEqual({ status: 'busy' })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('runs one queued edit in an ephemeral sandbox and stops it', async () => {
    mocks.next.mockResolvedValue({
      data: { claim_expires_at: null },
      error: null,
    })
    expect(await (await GET(request())).json()).toEqual({ status: 'finished' })
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        image,
        persistent: false,
        resources: { vcpus: 1 },
        networkPolicy: { allow: ['database.example.com', 'api.openai.com'] },
      }),
    )
    expect(mocks.run).toHaveBeenCalledWith(
      expect.objectContaining({
        args: ['--import', 'tsx', 'scripts/run-daily-edit.ts'],
      }),
    )
    expect(mocks.stop).toHaveBeenCalledOnce()
  })

  it('allows image generation only when the thumbnail key is configured', async () => {
    vi.stubEnv('SIGHTINGS_NANO_BANANA_API_KEY', 'test-thumbnail-key')
    mocks.next.mockResolvedValue({
      data: { claim_expires_at: null },
      error: null,
    })

    expect((await GET(request())).status).toBe(200)
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        networkPolicy: {
          allow: [
            'database.example.com',
            'api.openai.com',
            'generativelanguage.googleapis.com',
          ],
        },
      }),
    )
    expect(mocks.run).toHaveBeenCalledWith(
      expect.objectContaining({
        env: expect.objectContaining({
          SIGHTINGS_NANO_BANANA_API_KEY: 'test-thumbnail-key',
        }),
      }),
    )
  })

  it('stops the sandbox even if the worker fails', async () => {
    mocks.next.mockResolvedValue({
      data: { claim_expires_at: null },
      error: null,
    })
    mocks.run.mockRejectedValue(new Error('command error'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await GET(request())).status).toBe(500)
      expect(mocks.stop).toHaveBeenCalledOnce()
    } finally {
      log.mockRestore()
    }
  })
})
