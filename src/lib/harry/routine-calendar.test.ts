import { expect, it } from 'vitest'
import { harryActivityInput } from './activity'
import {
  calendarWeek,
  describeHarryCadence,
  getHarryTaskLinks,
  getLatestHarryRun,
  groupRoutineRuns,
  harryRoutineSnapshotInput,
  type HarryRoutine,
} from './routine-calendar'

it('groups actual run times by Mountain date and keeps paused and event routines out of the grid', () => {
  const fixed: HarryRoutine = {
    id: 'one',
    title: 'Morning brief',
    status: 'active',
    timing: 'fixed',
    nextRunAt: '2026-12-14T01:00:00Z',
    upcomingRuns: ['2026-12-13T18:00:00-07:00', '2026-12-15T14:00:00Z'],
  }
  const paused = { ...fixed, id: 'two', status: 'paused' } as const
  const event = { ...fixed, id: 'three', timing: 'event' } as const
  const { byDay, withoutTime } = groupRoutineRuns([fixed, paused, event])

  expect(calendarWeek('2026-12-13').at(0)).toBe('2026-12-07')
  expect(calendarWeek('2026-12-13').at(-1)).toBe('2026-12-13')
  expect(byDay.get('2026-12-13')).toEqual([
    { at: Date.parse(fixed.nextRunAt!), routine: fixed },
  ])
  expect(byDay.get('2026-12-15')).toHaveLength(1)
  expect(withoutTime).toEqual([paused, event])
})

it('projects missing daily and weekly cards after the synced occurrences', () => {
  const daily: HarryRoutine = {
    id: 'draft',
    title: 'Daily content draft',
    status: 'active',
    timing: 'fixed',
    cadence: 'FREQ=DAILY (America/Denver)',
    nextRunAt: '2026-12-13T09:00:00-07:00',
  }
  const groups: HarryRoutine = {
    ...daily,
    id: 'groups',
    cadence: 'FREQ=WEEKLY;BYDAY=SA,TU,WE,TH (America/Denver)',
    nextRunAt: '2026-12-15T10:30:00-07:00',
    upcomingRuns: ['2026-12-15T17:30:00Z'],
  }
  const limited = {
    ...daily,
    id: 'limited',
    cadence: 'FREQ=DAILY;COUNT=2 (America/Denver)',
  }
  const paused = { ...daily, id: 'paused', status: 'paused' } as const
  const { byDay } = groupRoutineRuns(
    [daily, groups, limited, paused],
    calendarWeek('2026-12-14'),
  )
  expect(byDay.get('2026-12-14')).toEqual([
    { at: Date.parse('2026-12-14T16:00:00Z'), routine: daily, projected: true },
  ])
  expect(byDay.get('2026-12-15')?.map(({ projected }) => projected)).toEqual([
    true,
    undefined,
  ])
  expect(byDay.get('2026-12-16')?.map(({ routine }) => routine.id)).toEqual([
    'draft',
    'groups',
  ])
  expect(byDay.get('2026-12-18')?.map(({ routine }) => routine.id)).toEqual([
    'draft',
  ])
  expect(byDay.get('2026-12-20')?.map(({ routine }) => routine.id)).toEqual([
    'draft',
  ])
})

it('keeps the recurring Mountain wall-clock time across daylight saving changes', () => {
  const daily: HarryRoutine = {
    id: 'daily',
    title: 'Daily draft',
    status: 'active',
    timing: 'fixed',
    cadence: 'FREQ=DAILY (America/Denver)',
    nextRunAt: '2027-03-13T09:00:00-07:00',
  }
  const missingClock = {
    ...daily,
    id: 'early',
    nextRunAt: '2027-03-13T02:30:00-07:00',
  }
  const { byDay } = groupRoutineRuns([daily, missingClock], ['2027-03-14'])
  expect(byDay.get('2027-03-14')).toEqual([
    { at: Date.parse('2027-03-14T15:00:00Z'), routine: daily, projected: true },
  ])
})

it('shows later daily occurrences and groups repeat checks into a readable window', () => {
  const followUps: HarryRoutine = {
    id: 'follow-up',
    title: 'Unscheduled job follow-ups',
    status: 'active',
    timing: 'flexible',
    cadence: 'FREQ=DAILY;BYHOUR=15,17;BYMINUTE=0;BYSECOND=0 (America/Denver)',
    nextRunAt: '2026-12-13T15:00:00-07:00',
  }
  const afterClockOut: HarryRoutine = {
    ...followUps,
    id: 'clock-out',
    timing: 'condition',
    cadence:
      'FREQ=DAILY;BYHOUR=11,12,13,14,15,16,17,18,19,20,21,22,23;BYMINUTE=0,10,20,30,40,50;BYSECOND=0 (America/Denver)',
    nextRunAt: '2026-12-13T20:10:00-07:00',
  }
  const hourly: HarryRoutine = {
    ...afterClockOut,
    id: 'hourly',
    cadence: 'FREQ=HOURLY (America/Denver)',
    nextRunAt: '2026-12-13T20:17:59-07:00',
  }
  const { byDay } = groupRoutineRuns(
    [followUps, afterClockOut, hourly],
    ['2026-12-13', '2026-12-26'],
  )
  expect(byDay.get('2026-12-26')).toEqual([
    {
      at: Date.parse('2026-12-26T00:17:59-07:00'),
      routine: hourly,
      projected: true,
      window: { through: Date.parse('2026-12-26T23:17:59-07:00'), count: 24 },
    },
    {
      at: Date.parse('2026-12-26T11:00:00-07:00'),
      routine: afterClockOut,
      projected: true,
      window: { through: Date.parse('2026-12-26T23:50:00-07:00'), count: 78 },
    },
    {
      at: Date.parse('2026-12-26T15:00:00-07:00'),
      routine: followUps,
      projected: true,
    },
    {
      at: Date.parse('2026-12-26T17:00:00-07:00'),
      routine: followUps,
      projected: true,
    },
  ])
  expect(
    byDay.get('2026-12-13')?.filter(({ routine }) => routine === followUps),
  ).toHaveLength(2)
})

it('retains a dated report card after the routine sync advances to the next run', () => {
  const routine: HarryRoutine = {
    id: 'ideas',
    title: 'Find new Sasquatch video ideas',
    status: 'active',
    timing: 'fixed',
    cadence: 'FREQ=DAILY (America/Denver)',
    nextRunAt: '2026-12-14T08:30:00-07:00',
  }
  const report = {
    routineId: routine.id,
    scheduledFor: '2026-12-13T08:30:00-07:00',
    day: '2026-12-13',
    ideas: [],
  }
  const { byDay } = groupRoutineRuns([routine], calendarWeek('2026-12-13'), [
    report,
  ])
  expect(byDay.get(report.day)).toEqual([
    { at: Date.parse(report.scheduledFor), routine, reported: true },
  ])
  expect(byDay.get('2026-12-12')).toBeUndefined()
  expect(byDay.get('2026-12-14')).toHaveLength(1)
})

it('requires a coverage note when verified routines are incomplete', () => {
  const payload = {
    observedAt: '2026-12-12T22:00:00Z',
    complete: true,
    routines: [
      {
        id: 'run-1',
        title: 'Schedule review',
        status: 'active',
        timing: 'fixed',
        url: 'https://chatgpt.com/c/example',
      },
    ],
  }
  expect(harryRoutineSnapshotInput.safeParse(payload).success).toBe(true)
  expect(
    harryRoutineSnapshotInput.safeParse({ ...payload, complete: false })
      .success,
  ).toBe(false)
  expect(
    harryRoutineSnapshotInput.safeParse({
      ...payload,
      complete: false,
      coverageNote: 'Two paused routines were unavailable.',
    }).success,
  ).toBe(true)
  expect(
    harryRoutineSnapshotInput.safeParse({
      ...payload,
      routines: [{ ...payload.routines[0], prompt: 'Private instructions' }],
    }).success,
  ).toBe(false)
  expect(
    harryRoutineSnapshotInput.safeParse({
      ...payload,
      routines: [
        { ...payload.routines[0], url: 'https://other.example/tasks' },
      ],
    }).success,
  ).toBe(false)
})

it('accepts verified activity lists without requiring inaccessible run history', () => {
  const partial = {
    observedAt: '2026-12-12T22:00:00Z',
    complete: false,
    coverageNote: 'Successful runs are missing from the source.',
    activity: { attention: [], work: [] },
  }
  expect(harryActivityInput.safeParse(partial).success).toBe(true)
  expect(
    harryActivityInput.safeParse({ ...partial, complete: true }).success,
  ).toBe(false)
  expect(
    harryActivityInput.safeParse({ ...partial, activity: {} }).success,
  ).toBe(false)
})

it('accepts saved task detail and separates the instructions link from history', () => {
  const routine: HarryRoutine = {
    id: 'a'.repeat(32),
    title: 'Bid watch',
    status: 'active',
    timing: 'condition',
    cadence: 'FREQ=WEEKLY;BYDAY=MO;COUNT=12 (America/Denver)',
    details: {
      checks: ['Check public notices for local floor-care bids.'],
      notifies: 'Alert on actionable bids.',
    },
  }
  const result = harryRoutineSnapshotInput.parse({
    observedAt: '2026-12-12T22:00:00Z',
    complete: true,
    routines: [routine],
  })
  expect(result.routines[0].details).toEqual(routine.details)
  expect(describeHarryCadence(routine)).toBe('Mondays · up to 12 checks')
  expect(
    describeHarryCadence({ ...routine, cadence: 'FREQ=MONTHLY;BYMONTHDAY=4' }),
  ).toBeUndefined()
  const links = getHarryTaskLinks(routine)
  expect(new URL(links.task!).searchParams.get('automationId')).toBe(routine.id)
  expect(links.instructions).toBe(`${links.task}&edit=true`)
})

it('matches reported run times by stable ID and prefers a verified outcome at the same time', () => {
  const routine: HarryRoutine = {
    id: 'my-task',
    title: 'Bid watch',
    status: 'active',
    timing: 'condition',
  }
  const report = {
    id: 'my-task@2026-12-07T15:59:58.952Z',
    title: 'Bid watch',
    at: '2026-12-07T15:59:58.952317+00:00',
    status: 'unknown',
  } as const
  const verified = {
    ...report,
    id: 'full-receipt',
    routineId: routine.id,
    status: 'no_update',
    summary: 'No actionable notices.',
  } as const
  expect(getLatestHarryRun(routine, [report])).toEqual(report)
  expect(getLatestHarryRun(routine, [verified, report])).toEqual(verified)
  expect(getLatestHarryRun(routine, [report, verified])).toEqual(verified)
  expect(
    getLatestHarryRun(routine, [{ ...report, id: 'same-title' }]),
  ).toBeUndefined()
})
