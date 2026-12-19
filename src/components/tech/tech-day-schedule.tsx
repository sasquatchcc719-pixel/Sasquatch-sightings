import Link from 'next/link'
import { CalendarDays, DollarSign, Gift, MapPin } from 'lucide-react'
import type { TechCalendarEvent } from '@/lib/tech/calendar-events'
import type { TechAppointment } from '@/lib/tech/appointments'
import {
  getTechAppointmentPlacement,
  TECH_DAY_GRID_HEIGHT,
  TECH_DAY_HOURS,
  TECH_DAY_HOUR_HEIGHT,
} from '@/lib/tech/day-schedule'

function formatTime(value: string | null): string {
  if (!value) return 'Time TBD'
  const [hour, minute] = value.split(':').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2026, 0, 1, hour, minute)))
}

function formatHour(hour: number): string {
  if (hour === 12) return '12pm'
  return hour > 12 ? `${hour - 12}pm` : `${hour}am`
}

function appointmentTone(status: string): string {
  if (status === 'completed') {
    return 'border-slate-600 bg-slate-800 text-slate-100'
  }
  if (status === 'in_progress') {
    return 'border-amber-700 bg-amber-950 text-amber-100'
  }
  return 'border-emerald-700 bg-emerald-950 text-emerald-100'
}

function addressLabel(appointment: TechAppointment): string | null {
  if (!appointment.address) return null
  return [
    appointment.address.street1,
    appointment.address.city,
    appointment.address.state,
  ]
    .filter(Boolean)
    .join(', ')
}

function JobContent({ appointment }: { appointment: TechAppointment }) {
  const address = addressLabel(appointment)
  const serviceNames = appointment.lineItems.map((item) => item.name).join(', ')
  const amount = appointment.invoice?.total ?? appointment.quotedTotal ?? 0

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 truncate font-semibold">
          {appointment.businessName || appointment.customerName}
        </h2>
        {appointment.expectsGiftCard && appointment.paymentStatus !== 'paid' ? (
          <span title="Gift card expected" className="shrink-0 text-emerald-200">
            <Gift className="size-4" aria-hidden="true" />
            <span className="sr-only">Gift card expected</span>
          </span>
        ) : null}
        <span className="ml-auto shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold capitalize">
          {appointment.status.replaceAll('_', ' ')}
        </span>
      </div>
      {appointment.businessName ? (
        <p className="truncate text-[11px] text-slate-300">
          {appointment.customerName}
        </p>
      ) : null}
      <p className="mt-0.5 text-[11px] font-medium text-slate-200">
        {formatTime(appointment.startTime)} - {formatTime(appointment.endTime)}
      </p>
      {address ? (
        <p className="mt-1 flex items-start gap-1 text-[11px] text-slate-300">
          <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="line-clamp-1">{address}</span>
        </p>
      ) : null}
      {serviceNames ? (
        <p className="mt-1 line-clamp-2 text-xs text-slate-100">
          {serviceNames}
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-between pt-1 text-[11px] font-semibold">
        {appointment.hidePricing ? (
          <span />
        ) : (
          <span className="flex items-center gap-0.5">
            <DollarSign className="h-3 w-3" />
            {Number(amount).toFixed(2)}
          </span>
        )}
        <span>Open job</span>
      </div>
    </>
  )
}

function EventContent({ event }: { event: TechCalendarEvent }) {
  return (
    <>
      <h2 className="flex items-start gap-1 font-semibold">
        <CalendarDays className="mt-0.5 h-3 w-3 shrink-0" />
        <span className="break-words">{event.title}</span>
      </h2>
      <p className="mt-0.5 text-[11px] font-medium text-slate-200">
        {event.isAllDay
          ? 'All day'
          : `${formatTime(event.startTime)} - ${formatTime(event.endTime)}`}
      </p>
      {event.description ? (
        <p className="mt-1 text-xs whitespace-pre-wrap text-slate-100">
          {event.description}
        </p>
      ) : null}
    </>
  )
}

export function TechDaySchedule({
  appointments,
  events = [],
}: {
  appointments: TechAppointment[]
  events?: TechCalendarEvent[]
}) {
  const unscheduled = appointments.filter(
    (appointment) =>
      getTechAppointmentPlacement(
        appointment.startTime,
        appointment.endTime,
      ) === null,
  )

  const eventPlacement = (event: TechCalendarEvent) =>
    event.isAllDay || event.endTime <= '07:00:00'
      ? null
      : getTechAppointmentPlacement(event.startTime, event.endTime)

  return (
    <div className="space-y-3">
      {events
        .filter((event) => !eventPlacement(event))
        .map((event) => (
          <article
            key={event.id}
            aria-label={event.title}
            className="rounded-2xl border border-violet-700 bg-violet-950 p-3 text-violet-100 shadow-sm"
          >
            <EventContent event={event} />
          </article>
        ))}
      {unscheduled.map((appointment) => (
        <Link
          key={appointment.id}
          href={`/tech/jobs/${appointment.id}`}
          className={`flex min-h-32 flex-col rounded-2xl border p-3 shadow-sm ${appointmentTone(appointment.status)}`}
        >
          <JobContent appointment={appointment} />
        </Link>
      ))}

      <section className="overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-sm">
        <div className="grid grid-cols-[58px_1fr] border-b border-slate-700 bg-slate-800">
          <div className="border-r border-slate-700" />
          <div className="px-3 py-2 text-sm font-semibold text-slate-100">
            My schedule
          </div>
        </div>
        <div
          className="grid grid-cols-[58px_1fr]"
          style={{ height: TECH_DAY_GRID_HEIGHT }}
        >
          <div className="border-r border-slate-700 bg-slate-900">
            {TECH_DAY_HOURS.map((hour) => (
              <div
                key={hour}
                className="border-b border-slate-700 px-2 pt-2 text-right text-[11px] text-slate-300"
                style={{ height: TECH_DAY_HOUR_HEIGHT }}
              >
                {formatHour(hour)}
              </div>
            ))}
          </div>
          <div className="relative">
            {TECH_DAY_HOURS.map((hour) => (
              <div
                key={hour}
                className="border-b border-slate-700"
                style={{ height: TECH_DAY_HOUR_HEIGHT }}
              />
            ))}
            {events.map((event) => {
              const placement = eventPlacement(event)
              if (!placement) return null
              return (
                <article
                  key={event.id}
                  aria-label={event.title}
                  className="absolute right-2 left-2 overflow-auto rounded-2xl border border-violet-700 bg-violet-950 p-2 text-xs text-violet-100 shadow-sm"
                  style={{
                    top: placement.top + 5,
                    height: Math.max(placement.height - 10, 52),
                    right: appointments.some(
                      (appointment) =>
                        appointment.startTime &&
                        appointment.endTime &&
                        appointment.startTime < event.endTime &&
                        appointment.endTime > event.startTime,
                    )
                      ? '50%'
                      : undefined,
                  }}
                >
                  <EventContent event={event} />
                </article>
              )
            })}
            {appointments.map((appointment) => {
              const placement = getTechAppointmentPlacement(
                appointment.startTime,
                appointment.endTime,
              )
              if (!placement) return null

              return (
                <Link
                  key={appointment.id}
                  href={`/tech/jobs/${appointment.id}`}
                  className={`absolute right-2 left-2 flex flex-col overflow-hidden rounded-2xl border p-2 text-xs shadow-sm transition hover:brightness-110 ${appointmentTone(appointment.status)}`}
                  style={{
                    top: placement.top + 5,
                    height: Math.max(placement.height - 10, 52),
                    left: events.some(
                      (event) =>
                        eventPlacement(event) &&
                        appointment.startTime &&
                        appointment.endTime &&
                        appointment.startTime < event.endTime &&
                        appointment.endTime > event.startTime,
                    )
                      ? '50%'
                      : undefined,
                  }}
                >
                  <JobContent appointment={appointment} />
                </Link>
              )
            })}
          </div>
        </div>
      </section>
    </div>
  )
}
