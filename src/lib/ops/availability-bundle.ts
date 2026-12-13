import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ACTIVE_APPOINTMENT_STATUSES,
  calendarEventsToAppointmentWindows,
  DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES,
  timeToMinutes,
  type AvailabilityTemplate,
  type AvailabilityOverride,
  type ExistingAppointmentWindow,
} from '@/lib/ops/availability'

export type AvailabilityBundle = {
  templates: AvailabilityTemplate[]
  overrides: AvailabilityOverride[]
  appointments: ExistingAppointmentWindow[]
}

/**
 * Returns the first active appointment or blocking calendar event that
 * overlaps the proposed window on `date`, or null when the window is clear.
 * When `staffUserId` is given, that tech's calendar is checked along with
 * unassigned work and staff-agnostic calendar events; otherwise every
 * appointment counts.
 */
export async function findAppointmentConflict(
  supabase: SupabaseClient,
  params: {
    date: string
    startTime: string
    endTime: string
    excludeAppointmentId?: string
    staffUserId?: string
    staffAuthUserId?: string | null
  },
): Promise<ExistingAppointmentWindow | null> {
  const bundle = await loadAvailabilityBundle(supabase, params.date, {
    excludeAppointmentId: params.excludeAppointmentId,
    staffUserId: params.staffUserId,
    staffAuthUserId: params.staffAuthUserId,
  })
  const proposedStart = timeToMinutes(params.startTime)
  const proposedEnd = timeToMinutes(params.endTime)
  if (!(proposedEnd > proposedStart)) return null

  for (const window of bundle.appointments) {
    if (window.appointment_date !== params.date) continue
    if (
      window.status !== 'booked' &&
      !ACTIVE_APPOINTMENT_STATUSES.has(window.status)
    ) {
      continue
    }
    const existingStart = timeToMinutes(window.start_time)
    const existingEnd = timeToMinutes(window.end_time)
    if (proposedStart < existingEnd && existingStart < proposedEnd) {
      return window
    }
  }
  return null
}

export async function loadAvailabilityBundle(
  supabase: SupabaseClient,
  date: string,
  options?: {
    excludeAppointmentId?: string
    staffUserId?: string
    staffAuthUserId?: string | null
    readOnlyStrict?: boolean
  },
): Promise<AvailabilityBundle> {
  const { excludeAppointmentId, staffUserId } = options || {}
  let staffAuthUserId = options?.staffAuthUserId

  // Appointments point at staff_users.id, while legacy calendar events point
  // at auth.users.id. Resolve the second ID when a caller does not already
  // have it so both sources block the same technician's real calendar.
  if (staffUserId && staffAuthUserId === undefined) {
    const { data: staff } = await supabase
      .from('staff_users')
      .select('user_id')
      .eq('id', staffUserId)
      .maybeSingle()
    staffAuthUserId = staff?.user_id || null
  }

  let templatesQuery = supabase
    .from('availability_templates')
    .select('*')
    .eq('is_active', true)

  let overridesQuery = supabase
    .from('availability_overrides')
    .select('*')
    .eq('override_date', date)

  // Subcontracted visits are performed by an outside crew and occupy no truck,
  // so they must never consume our own bookable time.
  let appointmentsQuery = supabase
    .from('ops_appointments')
    .select(
      'id, appointment_date, start_time, end_time, status, assigned_staff_user_id',
    )
    .eq('appointment_date', date)
    .eq('is_subcontracted', false)

  let eventsQuery = supabase
    .from('ops_calendar_events')
    .select(
      'event_kind, start_date, end_date, start_time, end_time, is_all_day, assigned_staff_user_id',
    )
    .lte('start_date', date)
    .gte('end_date', date)

  if (staffUserId) {
    templatesQuery = templatesQuery.or(
      `staff_user_id.eq.${staffUserId},staff_user_id.is.null`,
    )
    overridesQuery = overridesQuery.or(
      `staff_user_id.eq.${staffUserId},staff_user_id.is.null`,
    )
    appointmentsQuery = appointmentsQuery.or(
      `assigned_staff_user_id.eq.${staffUserId},assigned_staff_user_id.is.null`,
    )
    const eventStaffFilters = [
      `assigned_staff_user_id.eq.${staffUserId}`,
      staffAuthUserId ? `assigned_staff_user_id.eq.${staffAuthUserId}` : null,
      'assigned_staff_user_id.is.null',
    ]
      .filter(Boolean)
      .join(',')
    eventsQuery = eventsQuery.or(eventStaffFilters)
  }

  const [templatesResult, overridesResult, appointmentsResult, eventsResult] =
    await Promise.all([
      templatesQuery,
      overridesQuery,
      appointmentsQuery,
      eventsQuery,
    ])

  if (options?.readOnlyStrict) {
    const failure = [
      templatesResult,
      overridesResult,
      appointmentsResult,
      eventsResult,
    ].find((result) => result.error)?.error
    if (failure) throw failure
  }
  let templates = (templatesResult.data || []) as AvailabilityTemplate[]

  if (staffUserId && templates.length > 0) {
    const staffSpecific = templates.filter(
      (t: AvailabilityTemplate & { staff_user_id?: string | null }) =>
        t.staff_user_id === staffUserId,
    )
    if (staffSpecific.length > 0) {
      templates = staffSpecific
    }
  }

  if (templates.length === 0 && options?.readOnlyStrict) {
    templates = DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES
  } else if (templates.length === 0) {
    console.warn(
      '⚠️  No active availability_templates found — auto-seeding defaults',
    )
    const defaults = DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES.map((t) => ({
      day_of_week: t.day_of_week,
      start_time: t.start_time,
      end_time: t.end_time,
      slot_interval_minutes: t.slot_interval_minutes,
      is_active: true,
    }))
    const { data: seeded } = await supabase
      .from('availability_templates')
      .upsert(defaults, { onConflict: 'day_of_week' })
      .select('*')
    if (seeded && seeded.length > 0)
      templates = seeded as AvailabilityTemplate[]
    else templates = DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES
  }

  let rows = (appointmentsResult.data || []) as Array<
    ExistingAppointmentWindow & { id: string }
  >
  if (excludeAppointmentId) {
    rows = rows.filter((a) => a.id !== excludeAppointmentId)
  }

  return {
    templates,
    overrides: (overridesResult.data || []) as AvailabilityOverride[],
    appointments: [
      ...rows.map(({ appointment_date, start_time, end_time, status }) => ({
        appointment_date,
        start_time,
        end_time,
        status,
      })),
      ...calendarEventsToAppointmentWindows(date, eventsResult.data || []),
    ],
  }
}
