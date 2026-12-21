// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  station: vi.fn(),
  inverter: vi.fn(),
  bank: vi.fn(),
  fleet: vi.fn(),
  db: vi.fn(),
  rpc: vi.fn(),
}))
vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.db }))
vi.mock('@/lib/property-weather', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/property-weather')>()),
  loadPropertyWeather: mocks.station,
}))
vi.mock('@/lib/property-battery-bank', () => ({
  loadPropertyBatteryBank: mocks.bank,
}))
vi.mock('@/lib/property-inverter', () => ({
  loadPropertyInverter: mocks.inverter,
}))
vi.mock('@/lib/echo-show-temperature', () => ({
  loadEchoShowPropertyContent: mocks.fleet,
}))
import { loadPropertyDashboard } from './property-dashboard'
const now = Date.parse('2026-12-18T23:00:00Z')
beforeEach(() => {
  mocks.bank.mockReset().mockResolvedValue(null)
  mocks.inverter.mockReset().mockResolvedValue(null)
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
    lte: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    range: vi.fn(),
    abortSignal: vi.fn(),
  }
  for (const method of [
    'select',
    'gte',
    'lte',
    'order',
    'limit',
    'range',
  ] as const)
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
  mocks.rpc.mockReset().mockReturnValue({
    abortSignal: vi.fn().mockResolvedValue({ data: [], error: null }),
  })
  mocks.db
    .mockReset()
    .mockReturnValue({ from: vi.fn().mockReturnValue(chain), rpc: mocks.rpc })
})
it('loads the entire day beyond the database 1000-row cap, including the newest readings', async () => {
  const rows = Array.from({ length: 1442 }, (_, minute) => ({
    observed_at: new Date(now - 86400_000 + minute * 60_000).toISOString(),
    weather: { outdoor_temperature_c: minute % 20 },
  }))
  const ranges: number[][] = []
  const from = vi.fn(() => {
    let start = 0
    let end = 999
    const query = {
      select: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      range: vi.fn((first: number, last: number) => {
        start = first
        end = last
        ranges.push([first, last])
        return query
      }),
      abortSignal: vi.fn(async () => ({
        data: rows.slice(start, Math.min(end + 1, start + 1000)),
        error: null,
      })),
    }
    return query
  })
  mocks.db.mockReturnValue({ from })

  const result = await loadPropertyDashboard(now)

  expect(result.history).toHaveLength(rows.length)
  expect(result.history[0].at).toBe((now - 86400_000) / 1000)
  expect(result.history.at(-1)?.at).toBe((now + 60_000) / 1000)
  expect(result.history.map((point) => point.at)).toEqual(
    rows.map((row) => Date.parse(row.observed_at) / 1000),
  )
  expect(ranges).toEqual([
    [0, 999],
    [1000, 1999],
  ])
  for (const call of from.mock.results) {
    expect(call.value.gte).toHaveBeenCalledWith(
      'observed_at',
      new Date(now - 86400_000).toISOString(),
    )
    expect(call.value.lte).toHaveBeenCalledWith(
      'observed_at',
      new Date(now + 60_000).toISOString(),
    )
  }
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
it.each([168, 720] as const)(
  'keeps daily extremes separate from the %i-hour chart and validates every sample',
  async (hours) => {
    const sampleAt = now - 48 * 3600_000
    mocks.rpc.mockReturnValue({
      abortSignal: vi.fn().mockResolvedValue({
        data: [
          {
            observed_at: new Date(sampleAt).toISOString(),
            weather: { outdoor_temperature_c: -10 },
          },
          {
            observed_at: new Date(now).toISOString(),
            weather: { outdoor_temperature_c: 0 },
          },
          {
            observed_at: new Date(now).toISOString(),
            weather: { privateGPS: 'exclude' },
          },
          {
            observed_at: new Date(now - 31 * 86400_000).toISOString(),
            weather: { outdoor_temperature_c: 5 },
          },
        ],
        error: null,
      }),
    })
    const result = await loadPropertyDashboard(now, true, hours)
    expect(result.history).toEqual([
      {
        at: Date.parse('2026-12-18T22:59:00Z') / 1000,
        outdoor_temperature_c: 0,
      },
    ])
    expect(result.chart_history).toEqual([
      { at: sampleAt / 1000, outdoor_temperature_c: -10 },
      { at: now / 1000, outdoor_temperature_c: 0 },
    ])
    expect(result.history_hours).toBe(hours)
    expect(result.history_sample_minutes).toBe(hours === 168 ? 15 : 60)
    expect(mocks.rpc).toHaveBeenCalledWith('read_property_weather_chart', {
      p_hours: hours,
      p_now: new Date(now).toISOString(),
    })
    mocks.db.mockClear()
    await loadPropertyDashboard(now, false, hours)
    expect(mocks.db).not.toHaveBeenCalled()
  },
)
it('reports a failed long-history query instead of replacing it with an empty chart', async () => {
  mocks.rpc.mockReturnValue({
    abortSignal: vi
      .fn()
      .mockResolvedValue({ data: null, error: { message: 'timeout' } }),
  })
  await expect(loadPropertyDashboard(now, true, 720)).rejects.toThrow(
    'Weather history unavailable',
  )
})

it('keeps live inverter readings independent from unavailable weather without claiming BMS connection', async () => {
  mocks.station.mockResolvedValue(null)
  const inverter = {
    fresh: true,
    observedAt: new Date(now).toISOString(),
    battery_voltage_v: 52.6,
    inverter_soc_pct: 100,
    soc_verified: false,
  }
  mocks.inverter.mockResolvedValue(inverter)
  const result = await loadPropertyDashboard(now, false)
  expect(result.inverter).toEqual(inverter)
  expect(result.inverter_connected).toBe(true)
  expect(result.house_link_connected).toBe(true)
  expect(result.current.weather_fresh).toBe(false)
  expect(result.battery_connected).toBe(false)
  mocks.inverter.mockResolvedValue({ ...inverter, fresh: false })
  expect((await loadPropertyDashboard(now, false)).inverter_connected).toBe(
    false,
  )
})

it('keeps live BMS bank independent from offline weather and inverter', async () => {
  mocks.station.mockResolvedValue(null)
  mocks.inverter.mockResolvedValue(null)
  const bank = {
    soc_pct: 48,
    fresh: true,
    source_kind: 'ess_host_bank_bms',
    individual_packs: false,
  }
  mocks.bank.mockResolvedValue(bank)
  const result = await loadPropertyDashboard(now, false)
  expect(result.battery_bank).toEqual(bank)
  expect(result.battery_connected).toBe(true)
  expect(result.house_link_connected).toBe(true)
  expect(result.inverter_connected).toBe(false)
  mocks.bank.mockResolvedValue({ ...bank, fresh: false })
  expect((await loadPropertyDashboard(now, false)).battery_connected).toBe(
    false,
  )
})
