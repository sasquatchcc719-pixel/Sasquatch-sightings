// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const read = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({ maybeSingle: read }),
        }),
      }),
    }),
  }),
}))
import {
  loadPropertyWeather,
  propertyWeatherPayloadSchema,
} from './property-weather'

const now = Date.parse('2026-12-18T22:00:00Z')
const payload = {
  stationId: 'shed-weather',
  observedAt: new Date(now).toISOString(),
  weather: { outdoor_temperature_c: 0, wind_speed_mps: 0 },
}
beforeEach(() => read.mockReset())
afterEach(() => vi.restoreAllMocks())

describe('property weather observation', () => {
  it('keeps measured zeroes and does not invent missing metrics', () => {
    const parsed = propertyWeatherPayloadSchema.parse(payload)
    expect(parsed.weather).toEqual({
      outdoor_temperature_c: 0,
      wind_speed_mps: 0,
    })
    expect(parsed.weather.outdoor_humidity_pct).toBeUndefined()
  })
  it('rejects nonfinite, out-of-range, foreign station and extra data', () => {
    for (const reading of [NaN, Infinity, -101, 81, '0', null])
      expect(
        propertyWeatherPayloadSchema.safeParse({
          ...payload,
          weather: { outdoor_temperature_c: reading },
        }).success,
      ).toBe(false)
    expect(
      propertyWeatherPayloadSchema.safeParse({ ...payload, stationId: 'other' })
        .success,
    ).toBe(false)
    expect(
      propertyWeatherPayloadSchema.safeParse({
        ...payload,
        customer: 'private',
      }).success,
    ).toBe(false)
    expect(
      propertyWeatherPayloadSchema.safeParse({
        ...payload,
        weather: { latitude: 39 },
      }).success,
    ).toBe(false)
  })
  it('never freshens an old observation because its receipt was just updated', async () => {
    read.mockResolvedValue({
      data: {
        station_id: 'shed-weather',
        observed_at: new Date(now - 181_000).toISOString(),
        received_at: new Date(now).toISOString(),
        readings: { weather: payload.weather },
      },
      error: null,
    })
    expect(await loadPropertyWeather(now)).toMatchObject({
      fresh: false,
      weather: { outdoor_temperature_c: 0 },
      observedAt: new Date(now - 181_000).toISOString(),
    })
  })
  it('loads real recent readings and returns unavailable on storage failure', async () => {
    read.mockResolvedValueOnce({
      data: {
        station_id: 'shed-weather',
        observed_at: payload.observedAt,
        received_at: payload.observedAt,
        readings: { weather: payload.weather, shed_temperature_c: 10 },
      },
      error: null,
    })
    expect(await loadPropertyWeather(now)).toMatchObject({
      fresh: true,
      shed_temperature_c: 10,
    })
    read.mockRejectedValueOnce(new Error('offline'))
    expect(await loadPropertyWeather(now)).toBeNull()
  })
})
