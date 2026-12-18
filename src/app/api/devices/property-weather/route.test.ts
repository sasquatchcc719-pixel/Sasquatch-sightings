// @vitest-environment node
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
const echo = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/server', () => ({ createAdminClient: () => ({ rpc }) }))
vi.mock('@/lib/echo-show-temperature', () => ({
  refreshEchoShowTemperature: echo,
}))
import { POST } from './route'

const token = 'a'.repeat(64)
const now = Date.parse('2026-12-18T22:00:00Z')
const payload = {
  stationId: 'shed-weather',
  observedAt: new Date(now - 5000).toISOString(),
  weather: { outdoor_temperature_c: 0, wind_speed_mps: 0 },
  shed_temperature_c: 12,
}
function request(
  body: unknown = payload,
  authorization = `Bearer ${token}`,
  contentType = 'application/json',
) {
  return new NextRequest('https://example.test/api/devices/property-weather', {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubEnv('ECHO_SHOW_CLIENT_ID', '')
  echo.mockReset().mockResolvedValue({ delivered: true })
  vi.stubEnv(
    'PROPERTY_WEATHER_INGEST_TOKEN_SHA256',
    createHash('sha256').update(token).digest('hex'),
  )
  rpc
    .mockReset()
    .mockResolvedValue({ data: { ok: true, updated: true }, error: null })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('scoped property weather ingestion', () => {
  it('requires the separate credential without touching storage', async () => {
    expect((await POST(request(payload, ''))).status).toBe(401)
    expect(
      (await POST(request(payload, `Bearer ${'b'.repeat(64)}`))).status,
    ).toBe(401)
    vi.stubEnv('PROPERTY_WEATHER_INGEST_TOKEN_SHA256', '')
    expect((await POST(request())).status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('stores only whitelisted measurements and the actual observation time', async () => {
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('ingest_property_weather', {
      p_observed_at: payload.observedAt,
      p_readings: { weather: payload.weather, shed_temperature_c: 12 },
    })
    expect(await response.text()).not.toContain(token)
  })
  it('reports an ignored old/duplicate snapshot without changing its timestamp', async () => {
    rpc.mockResolvedValueOnce({
      data: { ok: true, updated: false },
      error: null,
    })
    expect(await (await POST(request())).json()).toEqual({
      ok: true,
      updated: false,
    })
  })
  it('refreshes the existing Echo on a new sample but not a duplicate', async () => {
    vi.stubEnv('ECHO_SHOW_CLIENT_ID', 'configured')
    expect((await POST(request())).status).toBe(200)
    expect(echo).toHaveBeenCalledTimes(1)
    rpc.mockResolvedValueOnce({
      data: { ok: true, updated: false },
      error: null,
    })
    await POST(request())
    expect(echo).toHaveBeenCalledTimes(1)
  })
  it('rejects invalid timestamps and foreign data before calling storage', async () => {
    for (const observedAt of [
      'bad',
      new Date(now + 61_000).toISOString(),
      new Date(now - 86400_001).toISOString(),
    ])
      expect((await POST(request({ ...payload, observedAt }))).status).toBe(400)
    expect(
      (await POST(request({ ...payload, stationId: 'other' }))).status,
    ).toBe(400)
    expect(
      (
        await POST(
          request({ ...payload, weather: { outdoor_humidity_pct: 101 } }),
        )
      ).status,
    ).toBe(400)
    expect(
      (await POST(request({ ...payload, weather: { customer: 'private' } })))
        .status,
    ).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('bounds streamed bytes and requires valid JSON', async () => {
    expect((await POST(request('x'.repeat(8193)))).status).toBe(413)
    expect((await POST(request('{bad'))).status).toBe(400)
    expect(
      (await POST(request(payload, `Bearer ${token}`, 'text/plain'))).status,
    ).toBe(415)
    expect(rpc).not.toHaveBeenCalled()
  })
  it('does not claim a save when storage fails', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'offline' } })
    expect((await POST(request())).status).toBe(503)
  })
})
