import { NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { loadDavidHourlyWeeks } from '@/lib/ops/tech-performance'
import { createAdminClient } from '@/supabase/server'

export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    await requireAnyRole(['admin', 'owner'])
    const weeks = await loadDavidHourlyWeeks(createAdminClient())
    return NextResponse.json({ weeks }, { headers })
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized')
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers },
      )
    console.error('[schedule-efficiency] Failed to load', error)
    return NextResponse.json(
      { error: 'Hourly efficiency unavailable' },
      { status: 500, headers },
    )
  }
}
