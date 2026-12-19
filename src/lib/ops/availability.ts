import { schedulingSubtotal, type PricedLine } from './service-pricing'
import { calendarEventWindowForDate } from './calendar-event-range'

export type AvailabilityTemplate = {
  day_of_week: number
  start_time: string
  end_time: string
  slot_interval_minutes: number
  is_active: boolean
}

export type AvailabilityOverride = {
  override_date: string
  start_time: string | null
  end_time: string | null
  is_available: boolean
}

export type ExistingAppointmentWindow = {
  appointment_date: string
  start_time: string
  end_time: string
  status: string
}

export type CalendarEventWindow = {
  start_date: string
  end_date: string
  start_time: string | null
  end_time: string | null
  is_all_day: boolean
  event_kind?: string | null
}

export type SlotOption = {
  start_time: string
  end_time: string
}

export const DEFAULT_APPOINTMENT_BUFFER_MINUTES = 0

/**
 * Fixed 2-hour arrival-window block boundaries (minutes since midnight).
 * 09:00, 11:00, 13:00, 15:00
 */
export const BLOCK_STARTS_MINUTES = [540, 660, 780, 900] as const
export const BLOCK_DURATION_MINUTES = 120

/**
 * Hard ceiling on any single appointment's scheduled window.
 * No job should ever block more than 4 hours of calendar time regardless
 * of how many services or how the duration math works out.
 */
export const MAX_APPOINTMENT_MINUTES = 240 // 4 hours

export const DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES: AvailabilityTemplate[] = [
  {
    day_of_week: 1,
    start_time: '09:00',
    end_time: '18:00',
    slot_interval_minutes: 120,
    is_active: true,
  },
  {
    day_of_week: 2,
    start_time: '09:00',
    end_time: '18:00',
    slot_interval_minutes: 120,
    is_active: true,
  },
  {
    day_of_week: 3,
    start_time: '09:00',
    end_time: '18:00',
    slot_interval_minutes: 120,
    is_active: true,
  },
  {
    day_of_week: 4,
    start_time: '09:00',
    end_time: '18:00',
    slot_interval_minutes: 120,
    is_active: true,
  },
  {
    day_of_week: 5,
    start_time: '09:00',
    end_time: '18:00',
    slot_interval_minutes: 120,
    is_active: true,
  },
  {
    day_of_week: 6,
    start_time: '09:00',
    end_time: '18:00',
    slot_interval_minutes: 120,
    is_active: true,
  },
]

export const ACTIVE_APPOINTMENT_STATUSES = new Set([
  'booked',
  'confirmed',
  'on_my_way',
  'in_progress',
  'completed',
])

export function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

function minutesToTime(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`
}

function overlaps(
  startMinutes: number,
  endMinutes: number,
  busyStart: number,
  busyEnd: number,
): boolean {
  return startMinutes < busyEnd && endMinutes > busyStart
}

export function calendarEventsToAppointmentWindows(
  date: string,
  events: CalendarEventWindow[],
): ExistingAppointmentWindow[] {
  return events
    .filter((event) => {
      const isBlockingEvent = !event.event_kind || event.event_kind === 'block'
      return (
        isBlockingEvent && event.start_date <= date && event.end_date >= date
      )
    })
    .flatMap((event) => {
      const window = calendarEventWindowForDate(event, date)
      return window
        ? [
            {
              appointment_date: date,
              start_time: window.start_time,
              end_time: window.end_time,
              status: 'booked',
            },
          ]
        : []
    })
}

/**
 * Use the pre-increase service values for calendar blocks.
 * Simple tier-based system:
 *   $0-$300     → 2 hours (120 min)
 *   $301-$600   → 3 hours (180 min)
 *   $601+       → 4 hours (240 min)
 */
export function calculateAppointmentDurationFromTotal(
  totalDollars: number,
  lines: readonly PricedLine[] = [],
): number {
  const total = Number.isFinite(totalDollars)
    ? schedulingSubtotal(totalDollars, lines)
    : 0
  if (total <= 300) return 120
  if (total <= 600) return 180
  return 240
}

/**
 * @deprecated Use calculateAppointmentDurationFromTotal instead.
 * ONLY legitimate remaining use: commercial-estimate MEASURING visits, where
 * time scales with the space, not the dollar amount (admin estimates route).
 * Never use this to size or availability-check a real cleaning job — it
 * ignores quantity (15 stair-steps count as 1 minute), which caused the
 * 2026-06-12 slot-token incident and can double-book the calendar.
 */
export function calculateLineItemDurationMinutes(params: {
  durationMinutes: number
  quantity: number
  pricingUnit?: string | null
  unitPrice?: number | null
  catalogSlug?: string | null
  nameSnapshot?: string | null
  applyOversizedResidentialDollarDuration?: boolean
}): number {
  // For backwards compatibility, return base duration without quantity scaling
  const raw = Number.isFinite(params.durationMinutes)
    ? params.durationMinutes
    : 60
  return Math.max(0, Math.round(raw))
}

export function applyAppointmentBuffer(
  serviceMinutes: number,
  bufferMinutes: number = DEFAULT_APPOINTMENT_BUFFER_MINUTES,
): number {
  const normalizedServiceMinutes = Number.isFinite(serviceMinutes)
    ? serviceMinutes
    : 0
  const normalizedBuffer = Number.isFinite(bufferMinutes) ? bufferMinutes : 0
  // Cap at hard maximum BEFORE rounding up to block boundaries so the ceiling
  // is never exceeded due to rounding.
  const capped = Math.min(
    Math.max(0, normalizedServiceMinutes + normalizedBuffer),
    MAX_APPOINTMENT_MINUTES,
  )
  return Math.ceil(capped / 30) * 30
}

export function getAvailableSlots(params: {
  date: string
  requiredMinutes: number
  templates: AvailabilityTemplate[]
  overrides: AvailabilityOverride[]
  appointments: ExistingAppointmentWindow[]
  minStartMinutes?: number
  maxResults?: number
  requestedStartTime?: string
}): SlotOption[] {
  const {
    date,
    requiredMinutes,
    templates,
    overrides,
    appointments,
    minStartMinutes,
    maxResults = 6,
    requestedStartTime,
  } = params

  if (!date || requiredMinutes <= 0) {
    return []
  }

  const effectiveTemplates =
    templates.length > 0 ? templates : DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES
  const dayOfWeek = new Date(`${date}T12:00:00`).getDay()
  let dayTemplates = effectiveTemplates.filter(
    (template) => template.is_active && template.day_of_week === dayOfWeek,
  )
  // If admin saved partial/broken templates (rows exist but none for this weekday),
  // fall back to default hours so public booking still returns slots.
  if (dayTemplates.length === 0 && templates.length > 0) {
    dayTemplates = DEFAULT_FALLBACK_AVAILABILITY_TEMPLATES.filter(
      (template) => template.is_active && template.day_of_week === dayOfWeek,
    )
  }

  const dayOverrides = overrides.filter(
    (override) => override.override_date === date,
  )

  const blockedWindows = appointments
    .filter(
      (appointment) =>
        appointment.appointment_date === date &&
        ACTIVE_APPOINTMENT_STATUSES.has(appointment.status),
    )
    .map((appointment) => ({
      start: timeToMinutes(appointment.start_time),
      end: timeToMinutes(appointment.end_time),
    }))

  const slots: SlotOption[] = []
  const seen = new Set<number>()

  function trySlot(
    blockStart: number,
    windowStart: number,
    windowEnd: number,
  ): boolean {
    if (minStartMinutes !== undefined && blockStart < minStartMinutes) {
      return false
    }
    if (blockStart < windowStart) return false
    if (blockStart + requiredMinutes > windowEnd) return false
    if (seen.has(blockStart)) return false
    seen.add(blockStart)

    const slotEnd = blockStart + requiredMinutes

    const blockedByOverride = dayOverrides.some((override) => {
      if (!override.is_available) {
        if (!override.start_time || !override.end_time) {
          return true
        }

        return overlaps(
          blockStart,
          slotEnd,
          timeToMinutes(override.start_time),
          timeToMinutes(override.end_time),
        )
      }

      return false
    })

    if (blockedByOverride) return false

    const clashesWithAppointment = blockedWindows.some((busy) =>
      overlaps(blockStart, slotEnd, busy.start, busy.end),
    )

    if (clashesWithAppointment) return false

    slots.push({
      start_time: minutesToTime(blockStart),
      end_time: minutesToTime(slotEnd),
    })

    return true
  }

  for (const template of dayTemplates) {
    const windowStart = timeToMinutes(template.start_time)
    const windowEnd = timeToMinutes(template.end_time)

    // Fixed 2-hour grid starts
    for (const blockStart of BLOCK_STARTS_MINUTES) {
      trySlot(blockStart, windowStart, windowEnd)
    }

    // Gap-fill: offer starts right after each appointment ends, rounded
    // up to the nearest 30-minute mark so the calendar stays tidy.
    for (const busy of blockedWindows) {
      const gapStart = Math.ceil(busy.end / 30) * 30
      if (gapStart >= windowEnd) continue
      if ((BLOCK_STARTS_MINUTES as readonly number[]).includes(gapStart))
        continue
      trySlot(gapStart, windowStart, windowEnd)
    }
  }

  if (
    requestedStartTime &&
    /^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(requestedStartTime)
  ) {
    for (const template of dayTemplates)
      trySlot(
        timeToMinutes(requestedStartTime),
        timeToMinutes(template.start_time),
        timeToMinutes(template.end_time),
      )
  }
  slots.sort(
    (a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time),
  )
  const selected = slots.slice(0, maxResults)
  const requested = slots.find(
    (slot) =>
      requestedStartTime &&
      timeToMinutes(slot.start_time) === timeToMinutes(requestedStartTime),
  )
  if (requested && !selected.includes(requested) && maxResults > 0)
    selected.splice(Math.max(0, selected.length - 1), 1, requested)
  return selected
}

/**
 * Add minutes to a "HH:MM" / "HH:MM:SS" start time, clamped to the end of the
 * same day.
 *
 * After-hours work is booked by hand, so a late start plus a long job can run
 * past midnight. Wrapping the clock there wrote an end_time *earlier* than the
 * start (22:30 + 4h → 02:30), which reads as a negative-length block on the
 * schedule and makes every overlap check skip the row. Clamp instead: the job
 * ends when the day does.
 */
export function addMinutesToTimeWithinDay(
  value: string,
  minutesToAdd: number,
): string {
  const [hours, minutes] = value.split(':').map(Number)
  const total = (hours || 0) * 60 + (minutes || 0) + minutesToAdd
  const clamped = Math.max(0, Math.min(total, 23 * 60 + 59))
  const nextHours = Math.floor(clamped / 60)
  const nextMinutes = clamped % 60
  return `${String(nextHours).padStart(2, '0')}:${String(nextMinutes).padStart(2, '0')}:00`
}

/**
 * Which start time should stay selected after the slot list reloads.
 *
 * The admin booking form reloads openings whenever the day, the assigned tech,
 * or the service mix changes, and used to snap the start back to the first
 * opening whenever the selected time was not one of them. A hand-typed
 * after-hours time is never one of them — so assigning a tech (or adding a
 * service) after typing 6:00 PM silently moved the job back to 9:00 AM. A
 * deliberate custom time is the admin's decision and outranks the grid.
 */
export function resolveSelectedStartTime(params: {
  slots: SlotOption[]
  currentStartTime: string
  useCustomTime: boolean
}): string {
  const { slots, currentStartTime, useCustomTime } = params
  if (useCustomTime) return currentStartTime
  if (slots.length === 0) return currentStartTime

  const normalizedCurrent = `${currentStartTime}:00`.slice(0, 8)
  const stillValid = slots.some((slot) => slot.start_time === normalizedCurrent)
  if (stillValid) return currentStartTime

  return String(slots[0].start_time || '09:00').slice(0, 5)
}
