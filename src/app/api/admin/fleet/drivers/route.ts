import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { mountainDateKey } from '@/lib/fleet-driver-plans'

const roles: ('owner' | 'admin' | 'dispatcher')[] = [
  'owner',
  'admin',
  'dispatcher',
]
const settings = z
  .object({
    date: z.iso.date().optional(),
    trackerId: z.uuid(),
    staffUserId: z.uuid().nullable(),
    baseTrackerId: z.uuid().optional(),
  })
  .strict()

export async function GET(request?: NextRequest) {
  try {
    await requireAnyRole(roles)
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = createAdminClient()
  const params = request?.nextUrl.searchParams
  const from = params?.get('from') ?? mountainDateKey()
  const to = params?.get('to') ?? from
  if (
    !z.iso.date().safeParse(from).success ||
    !z.iso.date().safeParse(to).success ||
    to < from ||
    Date.parse(to) - Date.parse(from) > 93 * 86400000
  )
    return NextResponse.json(
      { error: 'Choose a valid calendar range' },
      { status: 400 },
    )
  const [assignments, staff, defaults, plans, vehicles] = await Promise.all([
    db
      .from('fleet_dispatch_tracking')
      .select('tracker_id,staff_user_id,base_label,enabled_at'),
    db
      .from('staff_users')
      .select('id,display_name')
      .eq('is_active', true)
      .order('display_name'),
    db
      .from('fleet_vehicle_driver_defaults')
      .select('tracker_id,staff_user_id,updated_at'),
    db
      .from('fleet_vehicle_driver_days')
      .select('work_date,tracker_id,staff_user_id,updated_at')
      .gte('work_date', from)
      .lte('work_date', to),
    db
      .from('fleet_trackers')
      .select('id,name')
      .eq('enabled', true)
      .order('name'),
  ])
  if (
    assignments.error ||
    staff.error ||
    defaults.error ||
    plans.error ||
    vehicles.error
  )
    return NextResponse.json(
      { error: 'Unable to load vehicle drivers' },
      { status: 503 },
    )
  return NextResponse.json(
    {
      assignments: assignments.data,
      staff: staff.data,
      defaults: defaults.data,
      plans: plans.data,
      vehicles: vehicles.data,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

export async function PATCH(request: NextRequest) {
  try {
    await requireAnyRole(roles)
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const input = settings.safeParse(await request.json().catch(() => null))
  if (!input.success)
    return NextResponse.json(
      { error: 'Choose a vehicle and technician' },
      { status: 400 },
    )
  const { trackerId, staffUserId, baseTrackerId, date } = input.data
  const db = createAdminClient()
  const result = await db.rpc('set_fleet_vehicle_driver_day', {
    p_date: date ?? mountainDateKey(),
    p_tracker_id: trackerId,
    p_staff_user_id: staffUserId,
    p_base_tracker_id: baseTrackerId ?? null,
  })
  if (result.error) {
    const invalid = result.error.code === '22023'
    return NextResponse.json(
      {
        error: invalid
          ? 'Choose an active vehicle, technician and saved base.'
          : 'Unable to save vehicle driver. Refresh and try again.',
      },
      { status: invalid ? 400 : 503 },
    )
  }
  return NextResponse.json({ ok: true })
}
