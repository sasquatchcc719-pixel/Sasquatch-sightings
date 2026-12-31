import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import {
  deleteRestorationEquipmentPlacement,
  projectChargesAreLocked,
} from '@/lib/ops/restoration-charge-deletion'

/** Pull a unit off the job (stops its per-day accrual), or put it back. */

/**
 * Record where this unit stands on a given visit.
 *
 * Upserted per (placement, visit): moving a fan twice on the same day is a
 * correction, not a second entry in the history. Moving it on a later visit
 * leaves every earlier day's layout intact, which is the point — the log should
 * show that two fans came off the wall and went into the closet on Monday.
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ placementId: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { placementId } = await params
    const supabase = createAdminClient()
    const body = await request.json()

    const appointmentId = body.appointment_id
      ? String(body.appointment_id)
      : null
    if (!appointmentId) {
      return NextResponse.json(
        { error: 'appointment_id is required — a move belongs to a visit' },
        { status: 400 },
      )
    }

    const mapX = body.map_x == null ? null : Number(body.map_x)
    const mapY = body.map_y == null ? null : Number(body.map_y)
    const assignRoom = 'area_id' in body && mapX == null && mapY == null
    if (!assignRoom && (!Number.isFinite(mapX) || !Number.isFinite(mapY))) {
      return NextResponse.json({ error: 'Choose a room or map position.' }, { status: 400 })
    }

    const { data: placement } = await supabase.from('restoration_equipment_placements')
      .select('project_id').eq('id', placementId).maybeSingle()
    if (!placement) return NextResponse.json({ error: 'Placement not found.' }, { status: 404 })
    const { data: visit } = await supabase.from('ops_appointments').select('id')
      .eq('id', appointmentId).eq('restoration_project_id', placement.project_id).maybeSingle()
    if (!visit) return NextResponse.json({ error: 'Check the selected visit.' }, { status: 400 })
    if (body.area_id != null) {
      const { data: area } = await supabase.from('restoration_areas').select('id')
        .eq('id', body.area_id).eq('project_id', placement.project_id).maybeSingle()
      if (!area) return NextResponse.json({ error: 'Check the equipment room.' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('restoration_equipment_positions')
      .upsert(
        {
          placement_id: placementId,
          appointment_id: appointmentId,
          map_x: mapX,
          map_y: mapY,
          area_id: body.area_id ?? null,
          moved_at: new Date().toISOString(),
        },
        { onConflict: 'placement_id,appointment_id' },
      )
      .select('placement_id, appointment_id, map_x, map_y, moved_at')
      .single()

    if (error) throw error
    return NextResponse.json({ position: data })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to move equipment'
    return NextResponse.json(
      { error: message },
      { status: message === 'Not authorized' ? 403 : 500 },
    )
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ placementId: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { placementId } = await params
    const supabase = createAdminClient()
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Invalid equipment update.' },
        { status: 400 },
      )
    }

    // Passing removed_at: null explicitly puts a unit back, for a mis-tap.
    if (body.removed_at === null) {
      const { data: unit, error } = await supabase
        .from('restoration_equipment_placements')
        .select('project_id, removed_on')
        .eq('id', placementId)
        .maybeSingle()
      if (error) throw error
      if (!unit || (body.project_id && body.project_id !== unit.project_id)) {
        return NextResponse.json(
          { error: 'Placement not found.' },
          { status: 404 },
        )
      }
      if (
        !unit.removed_on ||
        (body.expected_removed_on &&
          body.expected_removed_on !== unit.removed_on)
      ) {
        return NextResponse.json(
          { error: 'Equipment dates changed. Refresh the job.' },
          { status: 409 },
        )
      }
      const locked = await projectChargesAreLocked(supabase, unit.project_id)
      if (locked) {
        return NextResponse.json(
          {
            error:
              locked === 'project_financially_locked'
                ? 'This job is closed or invoiced. Equipment cannot be restored.'
                : 'Could not verify the job. Refresh and try again.',
          },
          { status: locked === 'project_financially_locked' ? 409 : 500 },
        )
      }

      // Restore this exact rental, leaving its start, map positions and readings intact.
      const { data: placement, error: restoreError } = await supabase
        .from('restoration_equipment_placements')
        .update({ removed_at: null, removed_on: null })
        .eq('id', placementId)
        .eq('project_id', unit.project_id)
        .eq('removed_on', unit.removed_on)
        .select(
          'id, catalog_code, placed_at, placed_on, removed_at, removed_on',
        )
        .maybeSingle()
      if (restoreError) throw restoreError
      if (!placement) {
        return NextResponse.json(
          { error: 'Equipment dates changed. Refresh the job.' },
          { status: 409 },
        )
      }
      return NextResponse.json({ placement })
    }

    const removedAt = body.removed_at
      ? String(body.removed_at)
      : new Date().toISOString()

    /**
     * The DAY it came out, from the visit it was pulled on. Billing counts the
     * days a unit sat on the job, so what matters is which day that was, not
     * what time the row was written.
     */
    const { data: pullVisit } = body.appointment_id
      ? await supabase
          .from('ops_appointments')
          .select('appointment_date')
          .eq('id', String(body.appointment_id))
          .maybeSingle()
      : { data: null }

    const removedOn = String(
      body.removed_on ??
        pullVisit?.appointment_date ??
        new Date().toLocaleDateString('en-CA', {
          timeZone: 'America/Denver',
        }),
    )

    const { data, error } = await supabase
      .from('restoration_equipment_placements')
      .update({ removed_at: removedAt, removed_on: removedOn })
      .eq('id', placementId)
      .select('id, catalog_code, placed_at, placed_on, removed_at, removed_on')
      .maybeSingle()

    if (error) throw error
    if (!data)
      return NextResponse.json(
        { error: 'placement_not_found' },
        { status: 404 },
      )
    return NextResponse.json({ placement: data })
  } catch (e) {
    const message =
      e instanceof Error ? e.message : 'Failed to update equipment'
    return NextResponse.json(
      { error: message },
      { status: message === 'Not authorized' ? 403 : 500 },
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ placementId: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { placementId } = await params
    const projectId = request.nextUrl.searchParams.get('projectId')
    if (!projectId) {
      return NextResponse.json(
        { error: 'projectId is required' },
        { status: 400 },
      )
    }

    const supabase = createAdminClient()
    const result = await deleteRestorationEquipmentPlacement(supabase, {
      projectId,
      placementId,
    })
    if (!result.ok) {
      if (result.error === 'project_financially_locked') {
        return NextResponse.json(
          {
            error:
              'This equipment charge is locked because the restoration job has already been closed or invoiced.',
          },
          { status: 409 },
        )
      }
      if (
        result.error === 'charge_not_found' ||
        result.error === 'project_not_found'
      ) {
        return NextResponse.json(
          { error: 'placement_not_found' },
          { status: 404 },
        )
      }
      throw new Error(result.error)
    }

    console.info('[restoration-charge-delete] equipment placement removed', {
      projectId,
      placementId,
      removedAmount: result.removedAmount,
    })
    return NextResponse.json(result)
  } catch (e) {
    console.error('[restoration-charge-delete] equipment placement failed', {
      error: e instanceof Error ? e.message : String(e),
    })
    const message =
      e instanceof Error ? e.message : 'Failed to remove placement'
    return NextResponse.json(
      { error: message },
      { status: message === 'Not authorized' ? 403 : 500 },
    )
  }
}
