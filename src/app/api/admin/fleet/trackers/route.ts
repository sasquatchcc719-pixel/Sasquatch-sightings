import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { readDavidCanvassStatus } from '@/lib/gps/david-canvass-status'
import { readBoxTruckTravelProgress } from '@/lib/ops/box-truck-travel'
import { BOX_TRUCK_NAME } from '@/lib/truck-temperature'
import { createAdminClient } from '@/supabase/server'

export async function GET(request: NextRequest) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = createAdminClient()
  const { data, error } = await db
    .from('fleet_trackers')
    .select(
      'id,name,enabled,firmware,battery_v,gps_fix,last_seen_at,gps_at,latitude,longitude,speed_mps,bearing,satellites,fleet_dispatch_tracking(staff_user_id,staff_users(display_name))',
    )
    .order('name')
  if (error)
    return NextResponse.json(
      { error: 'Unable to load trackers' },
      { status: 503 },
    )
  const includeActivity = request.nextUrl.searchParams.get('activity') === '1'
  const vehicles = data?.map((item) => {
    const assignment = Array.isArray(item.fleet_dispatch_tracking)
      ? item.fleet_dispatch_tracking[0]
      : item.fleet_dispatch_tracking
    const person = Array.isArray(assignment?.staff_users)
      ? assignment.staff_users[0]
      : assignment?.staff_users
    const { fleet_dispatch_tracking: _, ...vehicle } = item
    return {
      ...vehicle,
      driverId: assignment?.staff_user_id ?? null,
      driverName: person?.display_name ?? null,
    }
  })
  const tracker =
    vehicles?.find((item) => item.driverName === 'David Gonzalez') ??
    vehicles?.find((item) => item.enabled && item.driverId != null) ??
    vehicles?.find((item) => item.name === BOX_TRUCK_NAME)
  const [hangingDoors, travelProgress] = includeActivity
    ? await Promise.all([
        readDavidCanvassStatus(db),
        tracker ? readBoxTruckTravelProgress(db, tracker) : null,
      ])
    : [null, null]
  return NextResponse.json(
    {
      trackers: vehicles,
      travelTrackerId: tracker?.id ?? null,
      ...(hangingDoors == null ? {} : { hangingDoors }),
      ...(travelProgress ? { travelProgress } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
