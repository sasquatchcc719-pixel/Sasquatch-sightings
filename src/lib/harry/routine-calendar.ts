import { z } from 'zod'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import type { HarryActivity } from './activity'
import type { HarryVideoIdeaReport } from './video-idea-report'

export const harryCalendarPath = '/admin/ai/harry/routine-calendar'

const instant = z.iso.datetime({ offset: true })
export const harryChatLink = z
  .url({
    protocol: /^https$/,
    hostname: /^(chatgpt\.com|chat\.openai\.com)$/,
  })
  .refine((url) => {
    const { username, password, port } = new URL(url)
    return !username && !password && !port
  }, 'Use a regular ChatGPT link.')
export const harryRunStatus = z.enum([
  'completed',
  'failed',
  'running',
  'no_update',
  'unknown',
])
const routine = z.strictObject({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(1200).optional(),
  details: z
    .strictObject({
      checks: z.array(z.string().trim().min(1).max(450)).min(1).max(6),
      notifies: z.string().trim().min(1).max(600).optional(),
      limits: z.string().trim().min(1).max(600).optional(),
    })
    .optional(),
  status: z.enum(['active', 'paused', 'finished']),
  timing: z.enum(['fixed', 'flexible', 'condition', 'event']),
  cadence: z.string().trim().min(1).max(160).optional(),
  nextRunAt: instant.optional(),
  upcomingRuns: z.array(instant).max(40).optional(),
  lastRun: z
    .strictObject({
      at: instant,
      status: harryRunStatus,
    })
    .optional(),
  url: harryChatLink.optional(),
})

export const harryRoutineRows = z.array(routine).max(100)

export const harryRoutineSnapshotInput = z
  .strictObject({
    observedAt: instant,
    complete: z.boolean(),
    routines: harryRoutineRows,
    coverageNote: z.string().trim().min(1).max(400).optional(),
  })
  .refine(
    ({ complete, coverageNote, routines }) =>
      complete || Boolean(coverageNote && routines.length),
    {
      message:
        'A partial calendar needs verified routines and a source-coverage note.',
    },
  )

export type HarryRoutine = z.infer<typeof routine>
export type HarryRoutineSnapshot = {
  syncedAt: string
  routines: HarryRoutine[]
  coverageNote?: string | null
}

export function getHarryTaskLinks(routine: HarryRoutine) {
  if (!/^[a-f0-9]{32}$/i.test(routine.id)) return { task: routine.url }

  const task = new URL('https://chatgpt.com/scheduled')
  task.searchParams.set('automationId', routine.id)
  task.searchParams.set('automationSource', 'cloud')
  const history = task.href
  task.searchParams.set('edit', 'true')
  return { task: history, instructions: task.href }
}

const weekdays = new Map([
  ['MO', 'Mondays'],
  ['TU', 'Tuesdays'],
  ['WE', 'Wednesdays'],
  ['TH', 'Thursdays'],
  ['FR', 'Fridays'],
  ['SA', 'Saturdays'],
  ['SU', 'Sundays'],
])
const dayList = new Intl.ListFormat('en-US', { style: 'short' })

export function describeHarryCadence(routine: HarryRoutine) {
  const { cadence, timing } = routine
  if (!cadence?.startsWith('FREQ=')) return cadence

  const entries = cadence.split(' (')[0].split(';')
  const rule = new URLSearchParams(entries.join('&'))
  const interval = Number(rule.get('INTERVAL') ?? 1)
  const count = Number(rule.get('COUNT'))
  const days = rule.get('BYDAY')?.split(',') ?? []
  const namedDays = [...weekdays]
    .filter(([key]) => days.includes(key))
    .map(([, name]) => name)
  if (
    !Number.isSafeInteger(interval) ||
    interval < 1 ||
    namedDays.length !== days.length ||
    [...rule.keys()].some(
      (key) =>
        ![
          'FREQ',
          'INTERVAL',
          'COUNT',
          'BYDAY',
          'BYHOUR',
          'BYMINUTE',
          'BYSECOND',
        ].includes(key),
    )
  ) {
    return undefined
  }

  const frequency = rule.get('FREQ')
  let label
  switch (frequency) {
    case 'MINUTELY':
      label = interval === 1 ? 'Every minute' : `Every ${interval} minutes`
      break
    case 'HOURLY':
      label = interval === 1 ? 'Hourly' : `Every ${interval} hours`
      break
    case 'DAILY':
      label = interval === 1 ? 'Daily' : `Every ${interval} days`
      break
    case 'WEEKLY':
      label = interval === 1 ? 'Weekly' : `Every ${interval} weeks`
      break
    default:
      return undefined
  }
  if (namedDays.length) {
    const weekdaysLabel =
      namedDays.join(',') === 'Mondays,Tuesdays,Wednesdays,Thursdays,Fridays'
        ? 'Weekdays'
        : dayList.format(namedDays)
    label =
      frequency === 'WEEKLY' && interval === 1
        ? weekdaysLabel
        : `${label} · ${weekdaysLabel}`
  }
  if (count === 1) return 'One-time'
  return count > 1
    ? `${label} · up to ${count} ${timing === 'condition' ? 'checks' : 'runs'}`
    : label
}

export function getLatestHarryRun(
  routine: HarryRoutine,
  runs: HarryActivity['runs'],
) {
  let latest:
    | (NonNullable<HarryRoutine['lastRun']> &
        Pick<HarryActivity['runs'][number], 'summary' | 'url'>)
    | undefined = routine.lastRun
  const prefix = `${routine.id}@`

  for (const run of runs) {
    const at = Date.parse(run.at)
    const matches = run.routineId
      ? run.routineId === routine.id
      : run.id.startsWith(prefix) &&
        Date.parse(run.id.slice(prefix.length)) === at
    if (!matches) continue

    const latestAt = latest ? Date.parse(latest.at) : -Infinity
    const addsOutcome = run.status !== 'unknown' && latest?.status === 'unknown'
    const addsSummary =
      run.status === latest?.status && run.summary && !latest.summary
    if (at > latestAt || (at === latestAt && (addsOutcome || addsSummary))) {
      latest = run
    }
  }
  return latest
}

export function shiftCalendarDay(day: string, amount: number) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0, 10)
}

export function calendarWeek(day: string) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  const monday = shiftCalendarDay(day, -((weekday + 6) % 7))
  return Array.from({ length: 7 }, (_, index) =>
    shiftCalendarDay(monday, index),
  )
}

const weekdayCodes = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const dayHours = Array.from({ length: 24 }, (_, hour) => hour)
const mountainClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Denver',
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
const mountainOffset = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Denver',
  timeZoneName: 'longOffset',
})

function mountainDayOffsets(day: string) {
  return new Set(
    ['00:00', '23:59'].map((time) =>
      mountainOffset
        .formatToParts(new Date(`${day}T${time}:00Z`))
        .find(({ type }) => type === 'timeZoneName')
        ?.value.slice(3),
    ),
  )
}

function mountainRunTime(
  day: string,
  clock: string,
  offsets: ReturnType<typeof mountainDayOffsets>,
) {
  const times = [...offsets]
    .filter(Boolean)
    .map((offset) => Date.parse(`${day}T${clock}${offset}`))
    .filter(
      (time) => Number.isFinite(time) && mountainClock.format(time) === clock,
    )
  // A missing or repeated local time at a DST change needs a source timestamp.
  return times.length === 1 ? times[0] : undefined
}

function clockParts(value: string | null, fallback: number[], max: number) {
  if (value === null) return fallback
  if (!/^\d+(,\d+)*$/.test(value)) return []
  const parts = [...new Set(value.split(',').map(Number))]
  return parts.every(
    (part) => Number.isInteger(part) && part >= 0 && part <= max,
  )
    ? parts.sort((a, b) => a - b)
    : []
}

export type CalendarRunWindow = { through: number; count: number }

function getProjectedRuns(
  cadence: string | undefined,
  recordedTimes: Set<number>,
  days: readonly string[],
) {
  if (!days.length) return []
  const recurrence = cadence?.match(
    /^(FREQ=[A-Z]+(?:;[A-Z]+=[A-Z0-9,]+)*) \(America\/Denver\)$/,
  )?.[1]
  if (!recurrence) return []

  const rule = new URLSearchParams(recurrence.replaceAll(';', '&'))
  const frequency = rule.get('FREQ')
  // A source timestamp is required for count-limited or unsupported rules.
  if (
    !['DAILY', 'WEEKLY', 'HOURLY'].some((value) => value === frequency) ||
    [...rule.keys()].some(
      (key) =>
        !['FREQ', 'BYDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND'].includes(key),
    )
  )
    return []

  const last = Math.max(...recordedTimes)
  const lastDay = mountainDateKey(new Date(last))
  const [hour, minute, second] = mountainClock
    .format(last)
    .split(':')
    .map(Number)
  const lastWeekday = weekdayCodes[new Date(`${lastDay}T12:00:00Z`).getUTCDay()]
  const scheduledWeekdays =
    rule.get('BYDAY')?.split(',') ??
    (frequency === 'WEEKLY' ? [lastWeekday] : weekdayCodes)
  const hours = clockParts(
    rule.get('BYHOUR'),
    frequency === 'HOURLY' ? dayHours : [hour],
    23,
  )
  const minutes = clockParts(rule.get('BYMINUTE'), [minute], 59)
  const seconds = clockParts(rule.get('BYSECOND'), [second], 59)
  if (
    scheduledWeekdays.some((day) => !weekdayCodes.includes(day)) ||
    seconds.length !== 1 ||
    hours.length * minutes.length > 144
  )
    return []
  const clocks = hours.flatMap((hour) =>
    minutes.map((minute) =>
      [hour, minute, seconds[0]]
        .map((part) => String(part).padStart(2, '0'))
        .join(':'),
    ),
  )

  return days.flatMap(
    (day): { day: string; at: number; window?: CalendarRunWindow }[] => {
      if (day < lastDay) return []
      const weekday = weekdayCodes[new Date(`${day}T12:00:00Z`).getUTCDay()]
      if (!scheduledWeekdays.includes(weekday)) return []
      const offsets = mountainDayOffsets(day)
      const times = clocks
        .map((clock) => mountainRunTime(day, clock, offsets))
        .filter((at): at is number => at !== undefined && at > last)
      if (times.length > 4) {
        return [
          {
            day,
            at: times[0],
            window: { through: times[times.length - 1], count: times.length },
          },
        ]
      }
      return times.map((at) => ({ day, at }))
    },
  )
}

type CalendarRun = {
  at: number
  routine: HarryRoutine
  projected?: true
  reported?: true
  window?: CalendarRunWindow
}

export function groupRoutineRuns(
  routines: HarryRoutine[],
  projectionDays: readonly string[] = [],
  ideaReports: readonly HarryVideoIdeaReport[] = [],
) {
  const byDay = new Map<string, CalendarRun[]>()
  const withoutTime: HarryRoutine[] = []
  const addRun = (day: string, run: CalendarRun) => {
    const sameDay = byDay.get(day) ?? []
    sameDay.push(run)
    byDay.set(day, sameDay)
  }
  for (const routine of routines) {
    const dates = new Set(
      [routine.nextRunAt, ...(routine.upcomingRuns ?? [])]
        .filter((date): date is string => Boolean(date))
        .map(Date.parse),
    )
    if (
      routine.status !== 'active' ||
      routine.timing === 'event' ||
      dates.size === 0
    ) {
      withoutTime.push(routine)
      continue
    }
    for (const at of dates) {
      const day = mountainDateKey(new Date(at))
      addRun(day, { at, routine })
    }
    for (const { day, at, window } of getProjectedRuns(
      routine.cadence,
      dates,
      projectionDays,
    )) {
      addRun(day, { at, routine, projected: true, ...(window && { window }) })
    }
  }
  for (const report of ideaReports) {
    const routine = routines.find(({ id }) => id === report.routineId)
    if (!routine) continue

    byDay.set(
      report.day,
      (byDay.get(report.day) ?? []).filter(
        ({ routine }) => routine.id !== report.routineId,
      ),
    )
    addRun(report.day, {
      at: Date.parse(report.scheduledFor),
      routine,
      reported: true,
    })
  }
  for (const runs of byDay.values()) runs.sort((a, b) => a.at - b.at)
  return { byDay, withoutTime }
}
