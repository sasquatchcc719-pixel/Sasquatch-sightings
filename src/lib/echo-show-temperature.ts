import { PROBE_STALE_MS, temperatureAlarm } from '@/lib/truck-temperature'
import { createAdminClient } from '@/supabase/server'
import { loadPropertyWeather } from '@/lib/property-weather'
import { echoShowWeatherContent } from '@/lib/echo-show-weather'

const COMMANDS_URL = 'https://api.amazonalexa.com/v1/datastore/commands'

type Feed = Record<string, unknown>
const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** Match the installed BoxTruckMonitor package, without turning null into 0°F. */
export function echoShowTemperatureContent(
  data: Feed | null,
  now = Date.now(),
) {
  const temperature = finite(data?.temperatureF)
  const low = finite(data?.lowF)
  const high = finite(data?.highF)
  const receivedAt =
    typeof data?.receivedAt === 'string' ? data.receivedAt : null
  const age = receivedAt ? now - Date.parse(receivedAt) : NaN
  const fresh =
    temperature != null &&
    data?.fresh === true &&
    age >= -60_000 &&
    age <= PROBE_STALE_MS
  const alarm =
    fresh && (data?.alarm === 'low' || data?.alarm === 'high')
      ? data.alarm
      : null
  return {
    temperatureF: temperature,
    lowF: low,
    highF: high,
    fresh,
    alarm,
    receivedAt,
    history: [],
    displayTemperature:
      temperature == null ? '—' : `${temperature.toFixed(1)}°F`,
    displayLow: low == null ? '—' : `${low.toFixed(0)}°F`,
    displayHigh: high == null ? '—' : `${high.toFixed(0)}°F`,
    updatedLabel: !data
      ? 'Feed unavailable'
      : temperature == null
        ? 'No reading'
        : fresh
          ? 'Live'
          : 'Last known',
    alarmActive: alarm != null,
    alarmLabel:
      alarm === 'low'
        ? 'FREEZE ALARM'
        : alarm === 'high'
          ? 'HIGH TEMPERATURE ALARM'
          : '',
  }
}

async function requestJson(url: string, init: RequestInit) {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok)
    throw new Error(`Temperature refresh upstream HTTP ${response.status}`)
  return response.json()
}

export async function loadEchoShowPropertyContent() {
  let rows: Array<{
    name: string
    probe_temperature_c: number | null
    probe_received_at: string | null
    temperature_low_f: number | null
    temperature_high_f: number | null
  }> | null = null
  try {
    const response = await createAdminClient()
      .from('fleet_trackers')
      .select(
        'name,probe_temperature_c,probe_received_at,temperature_low_f,temperature_high_f',
      )
      .in('name', ['Box Truck', 'Van'])
      .eq('enabled', true)
      .abortSignal(AbortSignal.timeout(8_000))
    if (!response.error) rows = response.data
  } catch {
    // Replace a misleading old "Live" label even when the source is unreachable.
  }
  const readings = ['Box Truck', 'Van'].map((name) => {
    const row = rows?.find((item) => item.name === name)
    if (!row) return echoShowTemperatureContent(null)
    const temperatureF =
      row.probe_temperature_c == null
        ? null
        : Math.round((row.probe_temperature_c * 1.8 + 32) * 10) / 10
    return echoShowTemperatureContent({
      temperatureF,
      receivedAt: row.probe_received_at,
      lowF: row.temperature_low_f,
      highF: row.temperature_high_f,
      fresh: true,
      alarm: temperatureAlarm(
        temperatureF,
        row.temperature_low_f,
        row.temperature_high_f,
      ),
    })
  })
  const station = await loadPropertyWeather().catch(() => null)
  return {
    boxTruck: readings[0],
    van: readings[1],
    weather: echoShowWeatherContent(station),
    sourceAvailable:
      rows != null &&
      readings.every((item) => item.updatedLabel !== 'Feed unavailable'),
  }
}

export async function refreshEchoShowTemperature() {
  const clientId = process.env.ECHO_SHOW_CLIENT_ID
  const clientSecret = process.env.ECHO_SHOW_CLIENT_SECRET
  const deviceId = process.env.ECHO_SHOW_DEVICE_ID
  if (!clientId || !clientSecret || !deviceId)
    throw new Error('Echo Show refresh is not configured')
  const property = await loadEchoShowPropertyContent()
  const readings = [property.boxTruck, property.van]
  const access = await requestJson('https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'alexa::datastore',
    }),
  })
  if (typeof access?.access_token !== 'string' || !access.access_token)
    throw new Error('Alexa did not return an access token')

  const dispatch = await requestJson(COMMANDS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${access.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      commands: [
        ...readings.map((content, index) => ({
          type: 'PUT_OBJECT',
          namespace: 'SasquatchPropertyMonitor',
          key: index === 0 ? 'boxTruck' : 'van',
          content,
        })),
        {
          type: 'PUT_OBJECT',
          namespace: 'SasquatchPropertyMonitor',
          key: 'weather',
          content: property.weather,
        },
      ],
      target: { type: 'DEVICES', items: [deviceId] },
      // A short retry window prevents yesterday's queued data replacing a newer update.
      attemptDeliveryUntil: new Date(Date.now() + 30_000).toISOString(),
    }),
  })
  const result = Array.isArray(dispatch?.results)
    ? dispatch.results.find(
        (item: { deviceId?: string }) => item.deviceId === deviceId,
      )
    : null
  const delivered = result?.type === 'SUCCESS'
  const pending =
    result?.type === 'DEVICE_UNAVAILABLE' &&
    typeof dispatch.queuedResultId === 'string'
  return {
    delivered,
    pending,
    failed: !delivered && !pending,
    sourceAvailable: property.sourceAvailable,
    weather: {
      fresh: property.weather.fresh,
      observedAt: property.weather.observedAt,
    },
    vehicles: readings.map((item, index) => ({
      vehicle: index === 0 ? 'Box Truck' : 'Van',
      fresh: item.fresh,
      temperatureF: item.temperatureF,
      receivedAt: item.receivedAt,
    })),
  }
}
