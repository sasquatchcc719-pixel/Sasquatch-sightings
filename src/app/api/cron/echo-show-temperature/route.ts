import { NextRequest, NextResponse } from 'next/server'
import { refreshEchoShowTemperature } from '@/lib/echo-show-temperature'

export const maxDuration = 30

export async function GET(request: NextRequest) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const result = await refreshEchoShowTemperature()
    console.info(
      '[echo-show-temperature]',
      JSON.stringify({
        delivered: result.delivered,
        pending: result.pending,
        failed: result.failed,
        sourceAvailable: result.sourceAvailable,
        fresh: result.vehicles.map((item) => ({
          vehicle: item.vehicle,
          fresh: item.fresh,
        })),
      }),
    )
    return NextResponse.json(result, {
      status: result.failed || !result.sourceAvailable ? 503 : 200,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch {
    // Never include skill credentials, bearer tokens or device IDs in responses/logs.
    console.error('[echo-show-temperature] Background refresh failed')
    return NextResponse.json(
      { error: 'Echo Show refresh failed' },
      { status: 503 },
    )
  }
}
