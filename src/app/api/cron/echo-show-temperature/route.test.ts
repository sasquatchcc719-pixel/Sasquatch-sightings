// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
const mocks = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('@/lib/echo-show-temperature', () => ({
  refreshEchoShowTemperature: mocks.refresh,
}))
import { GET } from './route'
beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'cron')
  mocks.refresh.mockReset()
})
afterEach(() => vi.unstubAllEnvs())
const request = (authorized = true) =>
  new NextRequest('https://example.com/api/cron/echo-show-temperature', {
    headers: authorized ? { authorization: 'Bearer cron' } : {},
  })
describe('Echo Show cron', () => {
  it('requires cron authorization before accessing the feed or Alexa', async () => {
    expect((await GET(request(false))).status).toBe(401)
    expect(mocks.refresh).not.toHaveBeenCalled()
  })
  it('reports actual delivery', async () => {
    mocks.refresh.mockResolvedValue({
      delivered: true,
      pending: false,
      failed: false,
      sourceAvailable: true,
      vehicles: [],
    })
    const r = await GET(request())
    expect(r.status).toBe(200)
    expect((await r.json()).delivered).toBe(true)
    expect(r.headers.get('cache-control')).toBe('no-store')
  })
  it('reports a failed source even when the unavailable status reached the display', async () => {
    mocks.refresh.mockResolvedValue({
      delivered: true,
      failed: false,
      sourceAvailable: false,
      vehicles: [],
    })
    expect((await GET(request())).status).toBe(503)
  })
  it('redacts upstream errors and credentials', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.refresh.mockRejectedValue(Error('SECRET access token'))
    const r = await GET(request())
    expect(r.status).toBe(503)
    expect(await r.text()).not.toContain('SECRET')
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('SECRET'))
    log.mockRestore()
  })
})
