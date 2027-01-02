import { airValues } from '@/lib/ops/restoration-air-values'
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { AIR_ROLES } from '@/lib/ops/restoration-psychrometry'
import { readingTimestamp } from '@/lib/ops/restoration-reading-time'
import { defaultDryStandard } from '@/lib/ops/restoration-moisture'

/**
 * Monitor-day readings. Three kinds, deliberately separate:
 *  - material  : a moisture percentage at a point placed on day 1
 *  - dehu      : inlet/outlet temp and RH at a dehumidifier
 *  - air       : ambient readings, which are not spatial and so are not on the map
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { id } = await params
    const supabase = createAdminClient()
    const body = await request.json()
    const appointmentId = body.appointment_id ? String(body.appointment_id) : null
    const kind = String(body.kind ?? '')

    /**
     * A reading is dated by the VISIT it belongs to, not by the moment it was
     * typed. Readings get entered in the truck afterwards, or the next morning,
     * or on Monday for Sunday's monitor — and `now()` puts Sunday's numbers on
     * Monday, where they collapse two visits into one column of the drying
     * chart and print the wrong date in a report an adjuster reads.
     *
     * Clamped to now, so a reading entered against a visit still in the future
     * cannot be stamped ahead of today.
     */
    const { data: visit } = appointmentId
      ? await supabase
          .from('ops_appointments')
          .select('appointment_date, start_time, restoration_project_id')
          .eq('id', appointmentId)
          .maybeSingle()
      : { data: null }
    const takenAt = readingTimestamp(visit, new Date())

    if (kind === 'material') {
      const value = Number(body.value)
      if (!Number.isFinite(value)) {
        return NextResponse.json({ error: 'value is required' }, { status: 400 })
      }
      const { data, error } = await supabase
        .from('restoration_readings')
        .insert({
          reading_point_id: String(body.reading_point_id),
          appointment_id: appointmentId,
          value,
          taken_at: takenAt,
          note: body.note ?? null,
          recorded_by_user_id: access.id,
        })
        .select('id, reading_point_id, value, taken_at')
        .single()
      if (error) throw error
      return NextResponse.json({ reading: data })
    }

    if (kind === 'air') {
      // The role is what makes the reading usable: outlet air from a dehu and
      // ambient air in the same room are the same two numbers, and only the
      // role says which is which.
      const role = String(body.role ?? '')
      if (!AIR_ROLES.some((r) => r.value === role)) {
        return NextResponse.json(
          { error: `role must be one of ${AIR_ROLES.map((r) => r.value).join(', ')}` },
          { status: 400 },
        )
      }

      if (!visit || visit.restoration_project_id !== id) {
        return NextResponse.json({ error: 'Select a visit for this job.' }, { status: 400 })
      }
      const values = airValues(body)
      if (!values) {
        return NextResponse.json({ error: 'Check the reading status, temperature and humidity.' }, { status: 400 })
      }
      const { data: project } = await supabase.from('restoration_projects')
        .select('id, closed_at').eq('id', id).maybeSingle()
      if (!project || project.closed_at) {
        return NextResponse.json({ error: 'This job is unavailable or closed.' }, { status: 409 })
      }

      const { data, error } = await supabase
        .from('restoration_air_readings')
        .insert({
          project_id: id,
          appointment_id: appointmentId,
          role,
          equipment_placement_id: body.equipment_placement_id ?? null,
          // Kept for the human reading the report: "Basement", "Dehu by stairs".
          location: String(body.location ?? '').trim() || role,
          ...values,
          taken_at: takenAt,
          note: body.note ?? null,
        })
        .select('id, role, location, reading_status, temp_f, rh_pct, taken_at')
        .single()
      if (error) throw error
      return NextResponse.json({ reading: data })
    }

    return NextResponse.json({ error: 'kind must be material or air' }, { status: 400 })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to record reading'
    return NextResponse.json({ error: message }, { status: message === 'Not authorized' ? 403 : 500 })
  }
}

/** Create a material reading point. Placed once, tapped on every later visit. */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech'])
    const { id } = await params
    const supabase = createAdminClient()
    const body = await request.json()

    /**
     * Points are numbered, not named.
     *
     * Naming every probe costs a decision per point on a job with a dozen of
     * them, and the names people reach for under that pressure repeat — this
     * job has two "Drywall 1"s and two "Drywall 2"s. A number is unambiguous,
     * costs nothing to assign, and can be replaced with a real name later for
     * the few points that earn one.
     *
     * Numbered from the highest existing number rather than the count, so
     * deleting point 3 of 5 does not make the next one a second 5.
     */
    let label = String(body.label ?? '').trim()
    if (!label) {
      const { data: existing } = await supabase
        .from('restoration_reading_points')
        .select('label')
        .eq('project_id', id)

      const highest = (existing ?? []).reduce((max, row) => {
        const asNumber = Number(String(row.label ?? '').trim())
        return Number.isInteger(asNumber) && asNumber > max ? asNumber : max
      }, 0)
      label = String(highest + 1)
    }

    const measured = body.dry_standard == null || body.dry_standard === ''
      ? null
      : Number(body.dry_standard)
    if (measured !== null && (!Number.isFinite(measured) || measured < 0)) {
      return NextResponse.json({ error: 'Enter a valid unaffected-material meter reading.' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('restoration_reading_points')
      .insert({
        project_id: id,
        area_id: body.area_id ?? null,
        label,
        material: body.material ?? null,
        map_x: body.map_x ?? null,
        map_y: body.map_y ?? null,
        dry_standard: measured ?? defaultDryStandard(body.material),
        dry_standard_source: measured === null ? null : 'field_measurement',
      })
      .select('id, label, material, dry_standard, dry_standard_source, map_x, map_y')
      .single()

    if (error) throw error
    return NextResponse.json({ point: data })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to create point'
    return NextResponse.json({ error: message }, { status: message === 'Not authorized' ? 403 : 500 })
  }
}
