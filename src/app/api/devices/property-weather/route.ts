import { createHash, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/supabase/server'
import { propertyWeatherPayloadSchema } from '@/lib/property-weather'
import { refreshEchoShowTemperature } from '@/lib/echo-show-temperature'

export const maxDuration = 30

export async function POST(request: NextRequest) {
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  const expected = process.env.PROPERTY_WEATHER_INGEST_TOKEN_SHA256
  if (
    !token ||
    !expected ||
    !/^[a-f0-9]{64}$/.test(expected) ||
    !timingSafeEqual(
      createHash('sha256').update(token).digest(),
      Buffer.from(expected, 'hex'),
    )
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (
    !request.headers
      .get('content-type')
      ?.toLowerCase()
      .startsWith('application/json')
  )
    return NextResponse.json({ error: 'JSON required' }, { status: 415 })
  const reader = request.body?.getReader()
  if (!reader)
    return NextResponse.json({ error: 'Body required' }, { status: 400 })
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 8192) {
      await reader.cancel()
      return NextResponse.json({ error: 'Body too large' }, { status: 413 })
    }
    chunks.push(value)
  }
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = propertyWeatherPayloadSchema.safeParse(body)
  if (!parsed.success)
    return NextResponse.json(
      { error: 'Invalid weather readings' },
      { status: 400 },
    )
  const age = Date.now() - Date.parse(parsed.data.observedAt)
  if (age < -60_000 || age > 24 * 60 * 60_000)
    return NextResponse.json(
      { error: 'Invalid observation time' },
      { status: 400 },
    )
  const { observedAt, stationId: _stationId, ...readings } = parsed.data
  try {
    const { data, error } = await createAdminClient().rpc(
      'ingest_property_weather',
      {
        p_observed_at: observedAt,
        p_readings: readings,
      },
    )
    if (error || data?.ok !== true)
      return NextResponse.json(
        { error: 'Weather storage unavailable' },
        { status: 503 },
      )
    if (data.updated && process.env.ECHO_SHOW_CLIENT_ID) {
      try {
        await refreshEchoShowTemperature()
      } catch {
        // Storage succeeded; the scheduled refresh can retry Echo delivery.
        console.warn('[property-weather] Echo refresh deferred')
      }
    }
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json(
      { error: 'Weather storage unavailable' },
      { status: 503 },
    )
  }
}
