import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { loadEchoShowPropertyContent } from '@/lib/echo-show-temperature'
import { loadPropertyDashboard } from '@/lib/property-dashboard'
import {
  loadPropertyBatteryHistory,
  propertyBatteryHistoryHoursSchema,
} from '@/lib/property-battery-history'
import {
  loadPropertyUvHistory,
  propertyUvRangeSchema,
} from '@/lib/property-uv-history'

export async function GET(request: Request) {
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  const hash = process.env.PROPERTY_DISPLAY_READ_TOKEN_SHA256
  if (
    !token ||
    !hash ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    !timingSafeEqual(
      createHash('sha256').update(token).digest(),
      Buffer.from(hash, 'hex'),
    )
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const params = new URL(request.url).searchParams
    if (params.get('view') === 'battery-history') {
      const hours = propertyBatteryHistoryHoursSchema.safeParse(
        Number(params.get('hours') ?? 24),
      )
      if (!hours.success)
        return NextResponse.json(
          { error: 'Invalid battery history window' },
          { status: 400 },
        )
      return NextResponse.json(await loadPropertyBatteryHistory(hours.data), {
        headers: { 'Cache-Control': 'no-store' },
      })
    }
    if (params.get('view') === 'uv-history') {
      const range = propertyUvRangeSchema.safeParse(
        params.get('range') ?? 'week',
      )
      if (!range.success)
        return NextResponse.json(
          { error: 'Invalid UV history range' },
          { status: 400 },
        )
      return NextResponse.json(await loadPropertyUvHistory(range.data), {
        headers: { 'Cache-Control': 'no-store' },
      })
    }
    if (params.get('view') === 'dashboard') {
      const hours = Number(params.get('hours') ?? 24)
      if (hours !== 24 && hours !== 168 && hours !== 720)
        return NextResponse.json(
          { error: 'Invalid history window' },
          { status: 400 },
        )
      return NextResponse.json(
        await loadPropertyDashboard(
          Date.now(),
          params.get('history') !== '0',
          hours,
        ),
        {
          headers: { 'Cache-Control': 'no-store' },
        },
      )
    }
    const { boxTruck, van, weather } = await loadEchoShowPropertyContent()
    return NextResponse.json(
      { boxTruck, van, weather },
      {
        headers: { 'Cache-Control': 'no-store' },
      },
    )
  } catch {
    return NextResponse.json(
      { error: 'Property readings unavailable' },
      { status: 503 },
    )
  }
}
