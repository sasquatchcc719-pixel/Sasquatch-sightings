import { mountainDateKey } from '@/lib/ops/calendar-dates'
import type { createAdminClient } from '@/supabase/server'
import type { z } from 'zod'
import { shiftCalendarDay } from './routine-calendar'
import {
  harryVideoIdeaReport,
  type harryVideoIdeaReportInput,
  type HarryVideoIdeaReport,
} from './video-idea-report'

type Db = ReturnType<typeof createAdminClient>

export async function getHarryVideoIdeaReports(
  db: Db,
  owner: string,
  weekStart: string,
): Promise<HarryVideoIdeaReport[]> {
  const { data, error } = await db
    .from('harry_video_idea_reports')
    .select('routine_id, scheduled_for, report_day, payload')
    .eq('owner_user_id', owner)
    .gte('report_day', weekStart)
    .lt('report_day', shiftCalendarDay(weekStart, 7))
    .order('report_day')
  if (error) throw error
  return (data ?? []).map((report) => ({
    ...harryVideoIdeaReport.parse(report.payload),
    routineId: report.routine_id,
    scheduledFor: report.scheduled_for,
    day: report.report_day,
  }))
}

export async function saveHarryVideoIdeaReport(
  db: Db,
  owner: string,
  input: z.infer<typeof harryVideoIdeaReportInput>,
) {
  const { routineId, scheduledFor, observedAt, ...report } = input
  const now = new Date()
  if (
    Date.parse(observedAt) > now.getTime() + 5 * 60_000 ||
    Date.parse(scheduledFor) > now.getTime()
  ) {
    throw new Error(
      'Use the scheduled time of a real run and the actual research collection time.',
    )
  }

  const { data, error } = await db.rpc('save_harry_video_idea_report', {
    p_owner: owner,
    p_routine_id: routineId,
    p_scheduled_for: scheduledFor,
    p_observed_at: observedAt,
    p_payload: report,
  })
  if (error) throw error
  return { saved: data === true, day: mountainDateKey(new Date(scheduledFor)) }
}
