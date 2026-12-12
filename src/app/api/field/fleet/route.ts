/**
 * Start-of-day fleet check-in (tech-accessible).
 * GET  - active assets with current meters
 * POST - { assetId, reading } log today's odometer/engine-hours and update
 *        the asset's current meter. The 10-second morning flow.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'

export async function GET(request: NextRequest) {
  let access
  try {
    access = await requireAnyRole(['admin', 'owner', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const supabase = createAdminClient()
  const activation = await supabase.rpc('apply_fleet_vehicle_driver_day')
  if (activation.error)
    return NextResponse.json(
      { error: 'Unable to load today’s vehicle assignment' },
      { status: 503 },
    )
  let vehicle: { id: string; name: string } | null = null
  const assignedOnly = request.nextUrl.searchParams.get('scope') === 'assigned'
  if (assignedOnly) {
    if (!access.staff?.id)
      return NextResponse.json({ assets: [], vehicle: null })
    const assigned = await supabase
      .from('fleet_dispatch_tracking')
      .select('tracker_id,fleet_trackers!inner(id,name,enabled)')
      .eq('staff_user_id', access.staff.id)
      .eq('fleet_trackers.enabled', true)
      .maybeSingle()
    if (assigned.error)
      return NextResponse.json(
        { error: 'Unable to load assigned vehicle' },
        { status: 503 },
      )
    const tracker = Array.isArray(assigned.data?.fleet_trackers)
      ? assigned.data.fleet_trackers[0]
      : assigned.data?.fleet_trackers
    if (!tracker) return NextResponse.json({ assets: [], vehicle: null })
    vehicle = { id: tracker.id, name: tracker.name }
  }
  let assets = supabase
    .from('fleet_assets')
    .select('id, name, asset_type, meter_type, current_meter, image_url')
    .eq('active', true)
  if (assignedOnly) assets = assets.eq('vehicle_tracker_id', vehicle!.id)
  const { data, error } = await assets.order('name', { ascending: true })
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json(
    { assets: data ?? [], ...(assignedOnly ? { vehicle } : {}) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export async function POST(request: NextRequest) {
  let access
  try {
    access = await requireAnyRole(['admin', 'owner', 'tech'])
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const supabase = createAdminClient()
  const body = await request.json()
  const assetId = String(body.assetId ?? '')
  const reading = Number(body.reading)
  if (!assetId || !Number.isFinite(reading) || reading < 0) {
    return NextResponse.json(
      { error: 'assetId and a valid reading are required' },
      { status: 400 },
    )
  }

  if (body.context === 'clock_in') {
    if (!access.staff?.id || typeof body.vehicleTrackerId !== 'string')
      return NextResponse.json(
        {
          error:
            'Your vehicle assignment changed. Refresh before logging hours.',
        },
        { status: 409 },
      )
    const result = await supabase.rpc('log_assigned_vehicle_meter', {
      p_asset_id: assetId,
      p_reading: reading,
      p_staff_user_id: access.staff.id,
      p_actor_user_id: access.id,
      p_tracker_id: body.vehicleTrackerId,
    })
    if (result.error)
      return NextResponse.json(
        {
          error:
            result.error.code === '22023'
              ? 'Check the reading and your current vehicle assignment, then refresh.'
              : 'Unable to save vehicle reading.',
        },
        { status: result.error.code === '22023' ? 409 : 503 },
      )
    return NextResponse.json({ ok: true })
  }

  const { data: asset } = await supabase
    .from('fleet_assets')
    .select('id, current_meter, meter_type')
    .eq('id', assetId)
    .maybeSingle()
  if (!asset) {
    return NextResponse.json({ error: 'Asset not found' }, { status: 404 })
  }
  if (asset.meter_type === 'none') {
    return NextResponse.json(
      { error: 'This asset has no meter to log' },
      { status: 400 },
    )
  }
  // Meters only go up — catch fat-finger entries below the last reading.
  if (asset.current_meter != null && reading < Number(asset.current_meter)) {
    return NextResponse.json(
      {
        error: `Reading ${reading} is below the last recorded ${asset.current_meter}. Double-check the number.`,
      },
      { status: 400 },
    )
  }

  const { error: logError } = await supabase.from('asset_meter_logs').insert({
    asset_id: assetId,
    user_id: access.id,
    reading,
  })
  if (logError) {
    return NextResponse.json({ error: logError.message }, { status: 500 })
  }
  // An oil change or another check-in may have saved a higher reading meanwhile.
  const { error: updateError } = await supabase
    .from('fleet_assets')
    .update({ current_meter: reading })
    .eq('id', assetId)
    .or(`current_meter.is.null,current_meter.lte.${reading}`)
  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
