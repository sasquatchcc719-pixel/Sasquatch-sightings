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
