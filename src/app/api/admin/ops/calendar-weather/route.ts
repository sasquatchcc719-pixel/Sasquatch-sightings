import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import {
  calendarForecast,
  calendarHourly,
  CALENDAR_WEATHER_LOCATION,
  loadCalendarWeather,
} from '@/lib/ops/calendar-weather'

export async function GET(request: NextRequest) {
  try {
    await requireAnyRole(['owner', 'admin', 'dispatcher'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const date = request.nextUrl.searchParams.get('date')
  if (date !== null && !z.iso.date().safeParse(date).success)
    return NextResponse.json(
      { error: 'Choose a valid forecast date' },
      { status: 400 },
    )
  try {
    const [{ updatedAt, periods }, hourly] = await Promise.all([
      loadCalendarWeather(date !== null),
      date === null
        ? loadCalendarWeather(true).catch(() => undefined)
        : undefined,
    ])
    return NextResponse.json(
      {
        location: CALENDAR_WEATHER_LOCATION,
        updatedAt,
        source: 'National Weather Service',
        ...(date
          ? { date, hours: calendarHourly(periods, date) }
          : { days: calendarForecast(periods, hourly?.periods) }),
      },
      { headers: { 'Cache-Control': 'private, max-age=300' } },
    )
  } catch {
    return NextResponse.json(
      { error: 'Weather forecast is temporarily unavailable.' },
      { status: 503 },
    )
  }
}
