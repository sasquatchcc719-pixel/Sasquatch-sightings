// @vitest-environment node
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/server', () => ({ createAdminClient: () => ({ rpc }) }))
import { POST } from './route'
const token = 'a'.repeat(64),
  now = Date.parse('2026-12-21T03:00:00Z')
const payload = {
  stationId: 'shed-battery-bank',
  observedAt: new Date(now).toISOString(),
  source_kind: 'ess_host_bank_bms',
  individual_packs: false,
  unit: 1,
  map_id: 1,
  voltage_v: 52.45,
  soc_pct: 48,
  temperature_c: 22,
  current_a: -2.6,
  remaining_ah: 194.6,
  full_ah: 400,
  error_raw: 0,
  warning_raw: 0,
}
function request(
  body: unknown = payload,
  auth = `Bearer ${token}`,
  type = 'application/json',
) {
  return new NextRequest(
    'https://example.test/api/devices/property-battery-bank',
    {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': type },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
  )
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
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
it('authenticates before storing the separate bank observation', async () => {
  expect((await POST(request(payload, ''))).status).toBe(401)
  expect(rpc).not.toHaveBeenCalled()
  expect((await POST(request())).status).toBe(200)
  const { stationId: _stationId, observedAt, ...readings } = payload
  expect(rpc).toHaveBeenCalledWith('ingest_property_battery_bank', {
    p_observed_at: observedAt,
    p_readings: readings,
  })
  rpc.mockResolvedValue({ data: { ok: true, updated: false }, error: null })
  expect(await (await POST(request())).json()).toEqual({
    ok: true,
    updated: false,
  })
})
it('rejects unknown sources, invalid samples, stale/future clocks and malformed bodies', async () => {
  for (const change of [
    { stationId: 'shed-inverter' },
    { source_kind: 'inverter' },
    { individual_packs: true },
    { soc_pct: 101 },
    { remaining_ah: 500 },
    { observedAt: new Date(now + 61000).toISOString() },
    { observedAt: new Date(now - 86400001).toISOString() },
  ])
    expect((await POST(request({ ...payload, ...change }))).status).toBe(400)
  expect((await POST(request('x'.repeat(8193)))).status).toBe(413)
  expect((await POST(request('{bad'))).status).toBe(400)
  expect(
    (await POST(request(payload, `Bearer ${token}`, 'text/plain'))).status,
  ).toBe(415)
  expect(rpc).not.toHaveBeenCalled()
})
it('reports storage failure without claiming delivery', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: 'offline' } })
  expect((await POST(request())).status).toBe(503)
})
