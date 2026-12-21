import { createAdminClient } from '@/supabase/server'
import { loadPropertyBatteryBank } from '@/lib/property-battery-bank'
import { loadPropertyInverter } from '@/lib/property-inverter'
import { loadEchoShowPropertyContent } from '@/lib/echo-show-temperature'
import {
  loadPropertyWeather,
  propertyWeatherPayloadSchema,
} from '@/lib/property-weather'

async function loadDashboardHistory(now: number) {
  const client = createAdminClient()
  const signal = AbortSignal.timeout(3500)
  const loadPage = (start: number) =>
    client
      .from('property_weather_history')
      .select('observed_at,weather')
      .gte('observed_at', new Date(now - 86400_000).toISOString())
      .lte('observed_at', new Date(now + 60_000).toISOString())
      .order('observed_at', { ascending: true })
      .range(start, start + 999)
      .abortSignal(signal)

  const first = await loadPage(0)
  if (first.error || (first.data?.length ?? 0) < 1000) return first

  // Supabase caps each response at 1000 rows. One observation per minute
  // means this fixed 24-hour window fits completely within two pages.
  const second = await loadPage(1000)
  return second.error
    ? second
    : { ...first, data: [...(first.data ?? []), ...(second.data ?? [])] }
}

/** Same numeric, scoped weather shape as the original Mac dashboard. */
export async function loadPropertyDashboard(
  now = Date.now(),
  includeHistory = true,
  historyHours: 24 | 168 | 720 = 24,
) {
  const [station, fleet, result, chartResult, inverter, batteryBank] =
    await Promise.all([
      loadPropertyWeather(now),
      loadEchoShowPropertyContent(),
      includeHistory ? loadDashboardHistory(now) : { data: [], error: null },
      includeHistory && historyHours > 24
        ? createAdminClient()
            .rpc('read_property_weather_chart', {
              p_hours: historyHours,
              p_now: new Date(now).toISOString(),
            })
            .abortSignal(AbortSignal.timeout(3500))
        : null,
      loadPropertyInverter(now),
      loadPropertyBatteryBank(now),
    ])
  if (chartResult?.error) throw new Error('Weather history unavailable')
  const parseHistory = (
    rows: { observed_at: string; weather: unknown }[],
    hours: number,
  ) =>
    rows.flatMap((row) => {
      const parsed = propertyWeatherPayloadSchema.safeParse({
        stationId: 'shed-weather',
        observedAt: row.observed_at,
        weather: row.weather,
      })
      const at = Date.parse(row.observed_at)
      return parsed.success &&
        at >= now - hours * 3600_000 &&
        at <= now + 60_000
        ? [{ at: at / 1000, ...parsed.data.weather }]
        : []
    })
  const history = parseHistory(result.error ? [] : (result.data ?? []), 24)
  const chartHistory = chartResult
    ? parseHistory(chartResult.data ?? [], historyHours)
    : []
  const fresh = station?.fresh === true
  return {
    server_time: now / 1000,
    current: {
      weather: station?.weather ?? {},
      weather_uploads: station ? 1 : 0,
      upload_age_s: station
        ? Math.max(0, (now - Date.parse(station.observedAt)) / 1000)
        : null,
      transport_ok: fresh,
      weather_fresh: fresh,
      transport_kind: 'lora',
      office_receiver_ready: fresh,
      air_sensor_ok: station?.shed_temperature_c !== undefined,
      shed_temperature_c: station?.shed_temperature_c,
      shed_humidity_pct: station?.shed_humidity_pct,
    },
    house_link_connected:
      fresh || inverter?.fresh === true || batteryBank?.fresh === true,
    inverter_connected: inverter?.fresh === true,
    inverter,
    battery_bank: batteryBank,
    battery_connected: batteryBank?.fresh === true,
    history,
    chart_history: chartHistory,
    history_hours: historyHours,
    history_sample_minutes:
      historyHours === 720 ? 60 : historyHours === 168 ? 15 : 1,
    history_started_at: history[0]?.at ?? null,
    vehicles: { boxTruck: fleet.boxTruck, van: fleet.van },
  }
}
