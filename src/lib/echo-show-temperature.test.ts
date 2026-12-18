// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const database = vi.hoisted(() => ({
  read: vi.fn(),
  select: vi.fn(),
  names: vi.fn(),
}))
const station = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('@/lib/property-weather', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./property-weather')>()),
  loadPropertyWeather: station.read,
}))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: (columns: string) => {
        database.select(columns)
        return {
          in: (_column: string, names: string[]) => {
            database.names(names)
            return { eq: () => ({ abortSignal: database.read }) }
          },
        }
      },
    }),
  }),
}))
import {
  echoShowTemperatureContent,
  refreshEchoShowTemperature,
} from './echo-show-temperature'
const now = Date.parse('2026-12-12T01:00:00Z')
const feed = {
  temperatureF: 43.1,
  lowF: 31,
  highF: null,
  fresh: true,
  alarm: null,
  receivedAt: new Date(now).toISOString(),
}
const fetchMock = vi.fn()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
  station.read.mockReset().mockResolvedValue(null)
  vi.stubEnv('ECHO_SHOW_CLIENT_ID', 'client')
  vi.stubEnv('ECHO_SHOW_CLIENT_SECRET', 'secret')
  database.read.mockReset().mockResolvedValue({
    data: [
      {
        name: 'Box Truck',
        probe_temperature_c: 6.1875,
        probe_received_at: feed.receivedAt,
        temperature_low_f: 31,
        temperature_high_f: null,
      },
      {
        name: 'Van',
        probe_temperature_c: 19.375,
        probe_received_at: feed.receivedAt,
        temperature_low_f: 33,
        temperature_high_f: null,
      },
    ],
    error: null,
  })
  database.select.mockClear()
  database.names.mockClear()
  vi.stubEnv('ECHO_SHOW_DEVICE_ID', 'amzn1.ask.device.kitchen')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
  })
function mockDispatch(type: string, queued = false) {
  fetchMock
    .mockResolvedValueOnce(json({ access_token: 'access' }))
    .mockResolvedValueOnce(
      json({
        results: [{ deviceId: 'amzn1.ask.device.kitchen', type }],
        ...(queued ? { queuedResultId: 'queue' } : {}),
      }),
    )
}
describe('home-card content', () => {
  it('preserves real zero degrees and guards null values', () => {
    expect(
      echoShowTemperatureContent({ ...feed, temperatureF: 0 })
        .displayTemperature,
    ).toBe('0.0°F')
    const missing = echoShowTemperatureContent({
      ...feed,
      temperatureF: null,
      lowF: null,
    })
    expect(missing).toMatchObject({
      temperatureF: null,
      displayTemperature: '—',
      displayLow: '—',
      fresh: false,
      alarmActive: false,
    })
  })
  it('marks stale probes as last known and suppresses old alarms', () => {
    const stale = echoShowTemperatureContent({
      ...feed,
      alarm: 'low',
      receivedAt: new Date(now - 6 * 60_000).toISOString(),
    })
    expect(stale).toMatchObject({
      displayTemperature: '43.1°F',
      updatedLabel: 'Last known',
      fresh: false,
      alarm: null,
      alarmActive: false,
    })
  })
  it('does not trust malformed timestamps or nonnumeric readings', () => {
    expect(
      echoShowTemperatureContent({ ...feed, receivedAt: 'bad' }).fresh,
    ).toBe(false)
    expect(
      echoShowTemperatureContent({ ...feed, temperatureF: '' }).temperatureF,
    ).toBeNull()
  })
  it('shows a source outage rather than a false live reading', () => {
    expect(echoShowTemperatureContent(null)).toMatchObject({
      displayTemperature: '—',
      updatedLabel: 'Feed unavailable',
      fresh: false,
      alarmActive: false,
    })
  })
})
describe('background delivery', () => {
  it('pushes current data to the existing kitchen device without a skill session', async () => {
    mockDispatch('SUCCESS')
    expect(await refreshEchoShowTemperature()).toMatchObject({
      delivered: true,
      pending: false,
      failed: false,
      vehicles: [
        { vehicle: 'Box Truck', temperatureF: 43.1, fresh: true },
        { vehicle: 'Van', temperatureF: 66.9, fresh: true },
      ],
    })
    expect(database.names).toHaveBeenCalledWith(['Box Truck', 'Van'])
    expect(database.select.mock.calls[0][0]).not.toMatch(
      /latitude|longitude|staff|sim|imei/,
    )
    expect(fetchMock.mock.calls[0][1].body.get('scope')).toBe(
      'alexa::datastore',
    )
    const body = JSON.parse(fetchMock.mock.calls[1][1].body)
    expect(body).toMatchObject({
      target: { type: 'DEVICES', items: ['amzn1.ask.device.kitchen'] },
      commands: [
        {
          namespace: 'SasquatchPropertyMonitor',
          key: 'boxTruck',
          type: 'PUT_OBJECT',
          content: { displayTemperature: '43.1°F' },
        },
        { key: 'van', content: { displayTemperature: '66.9°F' } },
        {
          key: 'weather',
          content: {
            updatedLabel: 'Station unavailable',
            displayTemperature: '—',
          },
        },
      ],
    })
    expect(Date.parse(body.attemptDeliveryUntil) - now).toBe(30_000)
  })
  it('includes the real station without exposing device or business fields', async () => {
    station.read.mockResolvedValue({
      stationId: 'shed-weather',
      observedAt: feed.receivedAt,
      receivedAt: feed.receivedAt,
      fresh: true,
      weather: { outdoor_temperature_c: 0, wind_speed_mps: 0 },
    })
    mockDispatch('SUCCESS')
    const result = await refreshEchoShowTemperature()
    expect(result.weather.fresh).toBe(true)
    const commands = JSON.parse(fetchMock.mock.calls[1][1].body).commands
    expect(commands[2]).toMatchObject({
      key: 'weather',
      content: { displayTemperature: '32.0°F', displayWind: '0.0 mph' },
    })
    expect(JSON.stringify(commands[2])).not.toMatch(
      /device_mac|latitude|longitude|customer|stationId/,
    )
  })
  it('reports offline delivery as pending, not successful', async () => {
    mockDispatch('DEVICE_UNAVAILABLE', true)
    expect(await refreshEchoShowTemperature()).toMatchObject({
      delivered: false,
      pending: true,
      failed: false,
    })
  })
  it.each([
    'INVALID_DEVICE',
    'DEVICE_PERMANENTLY_UNAVAILABLE',
    'INTERNAL_ERROR',
  ])('does not mistake HTTP 200 / %s for delivery', async (type) => {
    mockDispatch(type)
    expect(await refreshEchoShowTemperature()).toMatchObject({
      delivered: false,
      pending: false,
      failed: true,
    })
  })
  it('replaces old Live text when the temperature feed fails', async () => {
    database.read.mockRejectedValueOnce(new Error('offline'))
    fetchMock
      .mockResolvedValueOnce(json({ access_token: 'access' }))
      .mockResolvedValueOnce(
        json({
          results: [{ deviceId: 'amzn1.ask.device.kitchen', type: 'SUCCESS' }],
        }),
      )
    expect(await refreshEchoShowTemperature()).toMatchObject({
      sourceAvailable: false,
      delivered: true,
    })
    expect(
      JSON.parse(fetchMock.mock.calls[1][1].body).commands[0].content
        .updatedLabel,
    ).toBe('Feed unavailable')
  })
  it('fails closed when credentials are missing', async () => {
    vi.stubEnv('ECHO_SHOW_CLIENT_SECRET', '')
    await expect(refreshEchoShowTemperature()).rejects.toThrow('not configured')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
