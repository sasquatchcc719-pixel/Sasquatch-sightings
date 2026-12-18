import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { loadEchoShowPropertyContent } from '@/lib/echo-show-temperature'
import { loadPropertyDashboard } from '@/lib/property-dashboard'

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
    if (new URL(request.url).searchParams.get('view') === 'dashboard')
      return NextResponse.json(
        await loadPropertyDashboard(
          Date.now(),
          new URL(request.url).searchParams.get('history') !== '0',
        ),
        {
          headers: { 'Cache-Control': 'no-store' },
        },
      )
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
