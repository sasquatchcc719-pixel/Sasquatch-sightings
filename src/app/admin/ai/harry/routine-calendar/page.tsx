import { redirect } from 'next/navigation'
import { z } from 'zod'
import { getUserWithRole } from '@/lib/auth'
import { harryActivity } from '@/lib/harry/activity'
import { getHarryDashboardSnapshot } from '@/lib/harry/dashboard-store'
import { getHarryRoutineCalendar } from '@/lib/harry/routine-calendar-store'
import { calendarWeek } from '@/lib/harry/routine-calendar'
import { getHarryVideoIdeaReports } from '@/lib/harry/video-idea-report-store'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import { createAdminClient } from '@/supabase/server'
import { RoutineCalendar } from './routine-calendar'

export const metadata = { title: 'Harry · Routine Calendar' }

export default async function HarryRoutineCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string }>
}) {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')

  const today = mountainDateKey(new Date())
  const requestedDay = z.iso.date().safeParse((await searchParams).day)
  const selectedDay = requestedDay.success ? requestedDay.data : today
  const db = createAdminClient()
  const [calendar, activity, reports] = await Promise.allSettled([
    getHarryRoutineCalendar(db, user.id),
    getHarryDashboardSnapshot(db, user.id, 'activity', harryActivity),
    getHarryVideoIdeaReports(db, user.id, calendarWeek(selectedDay)[0]),
  ])

  return (
    <RoutineCalendar
      today={today}
      selectedDay={selectedDay}
      ownerId={user.id}
      snapshot={calendar.status === 'fulfilled' ? calendar.value : null}
      loadFailed={calendar.status === 'rejected'}
      runs={
        activity.status === 'fulfilled' ? (activity.value?.data.runs ?? []) : []
      }
      ideaReports={reports.status === 'fulfilled' ? reports.value : null}
    />
  )
}
