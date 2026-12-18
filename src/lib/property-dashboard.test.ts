// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  station: vi.fn(),
  fleet: vi.fn(),
  db: vi.fn(),
}))
vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.db }))
vi.mock('@/lib/property-weather', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/property-weather')>()),
  loadPropertyWeather: mocks.station,
}))
vi.mock('@/lib/echo-show-temperature', () => ({
  loadEchoShowPropertyContent: mocks.fleet,
}))
import { loadPropertyDashboard } from './property-dashboard'
const now = Date.parse('2026-12-18T23:00:00Z')
beforeEach(() => {
  mocks.station.mockResolvedValue({
    weather: { outdoor_temperature_c: 0 },
    observedAt: '2026-12-18T22:59:50Z',
    fresh: true,
    shed_temperature_c: 12,
  })
  mocks.fleet.mockResolvedValue({
    boxTruck: { displayTemperature: '38°F' },
    van: { displayTemperature: '49°F' },
  })
  const chain = {
    select: vi.fn(),
    gte: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    abortSignal: vi.fn(),
  }
  for (const method of ['select', 'gte', 'order', 'limit'] as const)
    chain[method].mockReturnValue(chain)
  chain.abortSignal.mockResolvedValue({
    data: [
      {
        observed_at: '2026-12-18T22:59:00Z',
        weather: { outdoor_temperature_c: 0 },
      },
      {
        observed_at: '2026-12-18T22:58:00Z',
        weather: { outdoor_temperature_c: 1, privateGPS: 'exclude' },
      },
      {
        observed_at: '2026-12-16T22:58:00Z',
        weather: { outdoor_temperature_c: 2 },
      },
    ],
    error: null,
  })
  mocks.db.mockReset().mockReturnValue({ from: vi.fn().mockReturnValue(chain) })
})
it('preserves zero and real timestamps and excludes invalid or out-of-range history', async () => {
  const result = await loadPropertyDashboard(now)
  expect(result.current.weather.outdoor_temperature_c).toBe(0)
  expect(result.current.upload_age_s).toBe(10)
  expect(result.history).toEqual([
    { at: Date.parse('2026-12-18T22:59:00Z') / 1000, outdoor_temperature_c: 0 },
  ])
  expect(result.vehicles.van.displayTemperature).toBe('49°F')
  expect(result.battery_connected).toBe(false)
})
it('does not query history for frequent current-value polls and never invents missing readings', async () => {
  mocks.station.mockResolvedValue(null)
  const result = await loadPropertyDashboard(now, false)
  expect(mocks.db).not.toHaveBeenCalled()
  expect(result.current.weather).toEqual({})
  expect(result.current.transport_ok).toBe(false)
  expect(result.current.upload_age_s).toBeNull()
})
