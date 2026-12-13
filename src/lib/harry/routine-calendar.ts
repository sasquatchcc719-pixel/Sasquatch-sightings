import { z } from 'zod'
import { mountainDateKey } from '@/lib/ops/calendar-dates'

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
const routine = z.strictObject({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(1200).optional(),
  status: z.enum(['active', 'paused', 'finished']),
  timing: z.enum(['fixed', 'flexible', 'condition', 'event']),
  cadence: z.string().trim().min(1).max(160).optional(),
  nextRunAt: instant.optional(),
  upcomingRuns: z.array(instant).max(40).optional(),
  lastRun: z
    .strictObject({
      at: instant,
      status: z.enum([
        'completed',
        'failed',
        'running',
        'no_update',
        'unknown',
      ]),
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

export function groupRoutineRuns(routines: HarryRoutine[]) {
  const byDay = new Map<string, { at: number; routine: HarryRoutine }[]>()
  const withoutTime: HarryRoutine[] = []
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
      const runs = byDay.get(day) ?? []
      runs.push({ at, routine })
      byDay.set(day, runs)
    }
  }
  for (const runs of byDay.values()) runs.sort((a, b) => a.at - b.at)
  return { byDay, withoutTime }
}
