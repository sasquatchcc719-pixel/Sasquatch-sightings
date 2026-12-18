// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { echoShowWeatherContent } from './echo-show-weather'
import type { PropertyWeather } from './property-weather'

const now = Date.parse('2026-12-18T22:00:00Z')
const station: PropertyWeather = {
  stationId: 'shed-weather',
  observedAt: new Date(now).toISOString(),
  receivedAt: new Date(now).toISOString(),
  fresh: true,
  weather: {
    outdoor_temperature_c: 0,
    outdoor_humidity_pct: 0,
    wind_speed_mps: 0,
    wind_gust_mps: 4.4704,
    wind_direction_deg: 211,
    daily_rain_mm: 2.54,
    rain_rate_mm_h: 0,
    uv_index: 0,
  },
}
describe('Echo weather content', () => {
  it('converts real station units and retains valid zero measurements', () => {
    expect(echoShowWeatherContent(station, now)).toMatchObject({
      fresh: true,
      updatedLabel: 'Live',
      displayTemperature: '32.0°F',
      displayHumidity: '0%',
      displayWind: '0.0 mph',
      displayGust: '10.0 mph',
      displayDirection: 'SSW · 211°',
      displayRain: '0.10 in',
      displayRainRate: '0.00 in/h',
      displayUV: '0.0',
      displayPressure: '—',
      displayShedTemperature: '—',
    })
  })
  it('never makes an old observation live just because the producer marked it fresh', () => {
    const stale = {
      ...station,
      observedAt: new Date(now - 181000).toISOString(),
    }
    expect(echoShowWeatherContent(stale, now)).toMatchObject({
      fresh: false,
      updatedLabel: 'Last known',
      displayTemperature: '32.0°F',
    })
    expect(
      echoShowWeatherContent({ ...station, observedAt: 'bad' }, now).fresh,
    ).toBe(false)
  })
  it('leaves an unavailable station empty instead of substituting other temperatures', () => {
    expect(echoShowWeatherContent(null, now)).toMatchObject({
      fresh: false,
      updatedLabel: 'Station unavailable',
      displayTemperature: '—',
      displayShedTemperature: '—',
    })
  })
})
