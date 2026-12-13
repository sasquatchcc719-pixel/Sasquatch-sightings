import { redirect } from 'next/navigation'
import { getUserWithRole } from '@/lib/auth'
import { harryActivity } from '@/lib/harry/activity'
import { getHarryDashboardSnapshot } from '@/lib/harry/dashboard-store'
import { getHarryRoutineCalendar } from '@/lib/harry/routine-calendar-store'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import { createAdminClient } from '@/supabase/server'
import { RoutineCalendar } from './routine-calendar'

export const metadata = { title: 'Harry · Routine Calendar' }

export default async function HarryRoutineCalendarPage() {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')

  const db = createAdminClient()
  const [calendar, activity] = await Promise.allSettled([
    getHarryRoutineCalendar(db, user.id),
    getHarryDashboardSnapshot(db, user.id, 'activity', harryActivity),
  ])

  return (
    <RoutineCalendar
      today={mountainDateKey(new Date())}
      ownerId={user.id}
      snapshot={calendar.status === 'fulfilled' ? calendar.value : null}
      loadFailed={calendar.status === 'rejected'}
      runs={
        activity.status === 'fulfilled' ? (activity.value?.data.runs ?? []) : []
      }
    />
  )
}
