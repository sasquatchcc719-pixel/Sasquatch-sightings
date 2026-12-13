import type { createAdminClient } from '@/supabase/server'
import {
  harryRoutineRows,
  harryRoutineSnapshotInput,
  type HarryRoutineSnapshot,
} from './routine-calendar'
import type { z } from 'zod'

type Db = ReturnType<typeof createAdminClient>

export async function getHarryRoutineCalendar(
  db: Db,
  owner: string,
): Promise<HarryRoutineSnapshot | null> {
  const { data, error } = await db
    .from('harry_routine_calendars')
    .select('synced_at, routines, coverage_note')
    .eq('owner_user_id', owner)
    .maybeSingle()
  if (error) throw error
  return data
    ? {
        syncedAt: data.synced_at,
        routines: harryRoutineRows.parse(data.routines),
        coverageNote: data.coverage_note,
      }
    : null
}

export async function saveHarryRoutineCalendar(
  db: Db,
  owner: string,
  input: z.infer<typeof harryRoutineSnapshotInput>,
) {
  if (Date.parse(input.observedAt) > Date.now() + 5 * 60_000)
    throw new Error('Use the actual schedule collection time.')
  if (
    new Set(input.routines.map(({ id }) => id)).size !== input.routines.length
  )
    throw new Error('Include each schedule ID only once.')

  const { data, error } = await db.rpc('save_harry_routine_calendar', {
    p_owner: owner,
    p_observed_at: input.observedAt,
    p_routines: input.routines,
    p_coverage_note: input.complete ? null : input.coverageNote,
  })
  if (error) throw error
  return typeof data === 'string' ? data : null
}
