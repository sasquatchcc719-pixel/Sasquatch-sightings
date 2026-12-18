import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'

export const PROPERTY_WEATHER_STALE_MS = 180_000
const value = (min: number, max: number) =>
  z.number().finite().min(min).max(max).optional()
export const propertyWeatherPayloadSchema = z
  .object({
    stationId: z.literal('shed-weather'),
    observedAt: z.string().datetime({ offset: true }),
    weather: z
      .object({
        outdoor_temperature_c: value(-100, 80),
        outdoor_humidity_pct: value(0, 100),
        wind_speed_mps: value(0, 111.76),
        wind_gust_mps: value(0, 111.76),
        wind_direction_deg: value(0, 360),
        rain_rate_mm_h: value(0, 25400),
        hourly_rain_mm: value(0, 25400),
        daily_rain_mm: value(0, 25400),
        weekly_rain_mm: value(0, 254000),
        monthly_rain_mm: value(0, 254000),
        yearly_rain_mm: value(0, 2540000),
        solar_radiation_w_m2: value(0, 2500),
        uv_index: value(0, 30),
        absolute_pressure_hpa: value(0, 1355),
        relative_pressure_hpa: value(0, 1355),
        gateway_temperature_c: value(-100, 80),
        gateway_humidity_pct: value(0, 100),
      })
      .strict(),
    shed_temperature_c: value(-45, 130),
    shed_humidity_pct: value(0, 100),
  })
  .strict()
  .refine(
    (data) =>
      Object.keys(data.weather).length > 0 ||
      data.shed_temperature_c !== undefined ||
      data.shed_humidity_pct !== undefined,
  )

export type PropertyWeather = z.infer<typeof propertyWeatherPayloadSchema> & {
  receivedAt: string
  fresh: boolean
}

/** Server-side only. Observation time never advances just because a relay retries. */
export async function loadPropertyWeather(
  now = Date.now(),
): Promise<PropertyWeather | null> {
  try {
    const { data, error } = await createAdminClient()
      .from('property_weather_latest')
      .select('station_id,observed_at,received_at,readings')
      .eq('station_id', 'shed-weather')
      .abortSignal(AbortSignal.timeout(3500))
      .maybeSingle()
    if (error || !data || !data.readings || typeof data.readings !== 'object')
      return null
    const parsed = propertyWeatherPayloadSchema.safeParse({
      ...data.readings,
      stationId: data.station_id,
      observedAt: data.observed_at,
    })
    if (
      !parsed.success ||
      typeof data.received_at !== 'string' ||
      !Number.isFinite(Date.parse(data.received_at))
    )
      return null
    const age = now - Date.parse(parsed.data.observedAt)
    return {
      ...parsed.data,
      receivedAt: data.received_at,
      fresh: age >= -60_000 && age <= PROPERTY_WEATHER_STALE_MS,
    }
  } catch {
    return null
  }
}
