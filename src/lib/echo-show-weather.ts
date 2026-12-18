import {
  PROPERTY_WEATHER_STALE_MS,
  type PropertyWeather,
} from '@/lib/property-weather'

export function echoShowWeatherContent(
  data: PropertyWeather | null,
  now = Date.now(),
) {
  const weather = data?.weather ?? {}
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value)
  const format = (value: unknown, unit: string, decimals = 1) =>
    number(value) ? `${(value as number).toFixed(decimals)}${unit}` : '—'
  const fahrenheit = (value: unknown) =>
    number(value) ? (value as number) * 1.8 + 32 : null
  const speed = (value: unknown) =>
    number(value) ? (value as number) * 2.236936 : null
  const inches = (value: unknown) =>
    number(value) ? (value as number) / 25.4 : null
  const age = data ? now - Date.parse(data.observedAt) : NaN
  const fresh = Boolean(
    data?.fresh && age >= -60_000 && age <= PROPERTY_WEATHER_STALE_MS,
  )
  const direction = weather.wind_direction_deg
  const compass = [
    'N',
    'NNE',
    'NE',
    'ENE',
    'E',
    'ESE',
    'SE',
    'SSE',
    'S',
    'SSW',
    'SW',
    'WSW',
    'W',
    'WNW',
    'NW',
    'NNW',
  ]
  return {
    fresh,
    observedAt: data?.observedAt ?? null,
    sourceLabel: 'Property weather station',
    updatedLabel: !data ? 'Station unavailable' : fresh ? 'Live' : 'Last known',
    displayTemperature: format(fahrenheit(weather.outdoor_temperature_c), '°F'),
    displayHumidity: format(weather.outdoor_humidity_pct, '%', 0),
    displayWind: format(speed(weather.wind_speed_mps), ' mph'),
    displayGust: format(speed(weather.wind_gust_mps), ' mph'),
    displayDirection: number(direction)
      ? `${compass[Math.round((direction as number) / 22.5) % 16]} · ${Math.round(direction as number)}°`
      : '—',
    displayRain: format(inches(weather.daily_rain_mm), ' in', 2),
    displayRainRate: format(inches(weather.rain_rate_mm_h), ' in/h', 2),
    displayPressure: format(
      number(weather.absolute_pressure_hpa)
        ? weather.absolute_pressure_hpa! / 33.8638867
        : null,
      ' inHg',
      2,
    ),
    displaySolar: format(weather.solar_radiation_w_m2, ' W/m²', 0),
    displayUV: format(weather.uv_index, '', 1),
    displayShedTemperature: format(fahrenheit(data?.shed_temperature_c), '°F'),
    displayGatewayTemperature: format(
      fahrenheit(weather.gateway_temperature_c),
      '°F',
    ),
  }
}
