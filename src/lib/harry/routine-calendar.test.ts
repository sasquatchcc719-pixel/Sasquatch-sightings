import { expect, it } from 'vitest'
import {
  calendarWeek,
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

it('accepts only complete snapshots with limited metadata and private ChatGPT links', () => {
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
