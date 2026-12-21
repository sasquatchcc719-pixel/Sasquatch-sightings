// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  dashboard: vi.fn(),
  uv: vi.fn(),
  battery: vi.fn(),
}))
vi.mock('@/lib/property-uv-history', async (original) => ({
  ...(await original<typeof import('@/lib/property-uv-history')>()),
  loadPropertyUvHistory: mocks.uv,
}))
vi.mock('@/lib/property-battery-history', async (original) => ({
  ...(await original<typeof import('@/lib/property-battery-history')>()),
  loadPropertyBatteryHistory: mocks.battery,
}))
vi.mock('@/lib/property-dashboard', () => ({
  loadPropertyDashboard: mocks.dashboard,
}))
vi.mock('@/lib/echo-show-temperature', () => ({
  loadEchoShowPropertyContent: mocks.load,
}))
import { GET } from './route'
const token = 'a'.repeat(64)
beforeEach(() => {
  mocks.battery.mockReset().mockResolvedValue({ points: [] })
  mocks.uv.mockReset().mockResolvedValue({ points: [] })
  vi.stubEnv(
    'PROPERTY_DISPLAY_READ_TOKEN_SHA256',
    createHash('sha256').update(token).digest('hex'),
  )
  mocks.load.mockReset().mockResolvedValue({
    boxTruck: { displayTemperature: '42°F' },
    van: { displayTemperature: '55°F' },
    weather: { displayTemperature: '37°F' },
    sourceAvailable: true,
  })
  mocks.dashboard
    .mockReset()
    .mockResolvedValue({ current: { weather: {} }, history: [], vehicles: {} })
})
afterEach(() => vi.unstubAllEnvs())
describe('scoped property display read', () => {
  it('rejects missing or mismatched tokens before reading data', async () => {
    expect((await GET(new Request('https://example.com'))).status).toBe(401)
    expect(
      (
        await GET(
          new Request('https://example.com', {
            headers: { authorization: `Bearer ${'b'.repeat(64)}` },
          }),
        )
      ).status,
    ).toBe(401)
    expect(mocks.load).not.toHaveBeenCalled()
  })
  it('returns only weather and the two approved vehicle readings without caching', async () => {
    const response = await GET(
      new Request('https://example.com', {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(response.status).toBe(200)
    expect(Object.keys(await response.json())).toEqual([
      'boxTruck',
      'van',
      'weather',
    ])
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
  it('requires the same scoped credential for dashboard numeric readings and bounded history', async () => {
    const url = 'https://example.com/?view=dashboard&history=0'
    expect((await GET(new Request(url))).status).toBe(401)
    expect(mocks.dashboard).not.toHaveBeenCalled()
    const response = await GET(
      new Request(url, { headers: { authorization: `Bearer ${token}` } }),
    )
    expect(response.status).toBe(200)
    expect(mocks.dashboard).toHaveBeenCalledWith(expect.any(Number), false, 24)
    expect(mocks.load).not.toHaveBeenCalled()
  })
  it.each([168, 720])(
    'loads the requested %i-hour history with the scoped credential',
    async (hours) => {
      const response = await GET(
        new Request(`https://example.com/?view=dashboard&hours=${hours}`, {
          headers: { authorization: `Bearer ${token}` },
        }),
      )
      expect(response.status).toBe(200)
      expect(mocks.dashboard).toHaveBeenCalledWith(
        expect.any(Number),
        true,
        hours,
      )
    },
  )
  it.each(['-1', '999999', 'NaN', ''])(
    'rejects an unsupported history window %s',
    async (hours) => {
      const response = await GET(
        new Request(`https://example.com/?view=dashboard&hours=${hours}`, {
          headers: { authorization: `Bearer ${token}` },
        }),
      )
      expect(response.status).toBe(400)
      expect(mocks.dashboard).not.toHaveBeenCalled()
    },
  )
})

it('requires display authorization and validates the UV history range before loading', async () => {
  const url = 'https://example.com/?view=uv-history&range=all'
  expect((await GET(new Request(url))).status).toBe(401)
  expect(mocks.uv).not.toHaveBeenCalled()
  for (const range of ['week', 'month', 'year', 'all']) {
    const response = await GET(
      new Request('https://example.com/?view=uv-history&range=' + range, {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mocks.uv).toHaveBeenLastCalledWith(range)
  }
  mocks.uv.mockClear()
  const bad = await GET(
    new Request('https://example.com/?view=uv-history&range=century', {
      headers: { authorization: `Bearer ${token}` },
    }),
  )
  expect(bad.status).toBe(400)
  expect(mocks.uv).not.toHaveBeenCalled()
})

it('scopes battery history reads and accepts only bounded windows', async () => {
  const url = 'https://example.com/?view=battery-history'
  expect((await GET(new Request(url))).status).toBe(401)
  expect(mocks.battery).not.toHaveBeenCalled()
  for (const hours of [24, 168, 720, 8760]) {
    const response = await GET(
      new Request(url + '&hours=' + hours, {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mocks.battery).toHaveBeenLastCalledWith(hours)
  }
  mocks.battery.mockClear()
  for (const hours of ['0', '1', '-1', '999999', 'NaN', ''])
    expect(
      (
        await GET(
          new Request(url + '&hours=' + hours, {
            headers: { authorization: `Bearer ${token}` },
          }),
        )
      ).status,
    ).toBe(400)
  expect(mocks.battery).not.toHaveBeenCalled()
})
