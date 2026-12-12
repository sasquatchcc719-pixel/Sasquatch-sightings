import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/supabase/server'

export async function GET(request: NextRequest) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { error } = await createAdminClient().rpc(
    'apply_fleet_vehicle_driver_day',
  )
  return NextResponse.json(
    error ? { error: 'Unable to activate vehicle plans' } : { ok: true },
    { status: error ? 503 : 200 },
  )
}
