import { redirect } from 'next/navigation'
import { getUserWithRole } from '@/lib/auth'
import { getHarryRoutineCalendar } from '@/lib/harry/routine-calendar-store'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import { createAdminClient } from '@/supabase/server'
import { RoutineCalendar } from './routine-calendar'

export const metadata = { title: 'Harry · Routine Calendar' }

export default async function HarryRoutineCalendarPage() {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')

  let snapshot = null
  let loadFailed = false
  try {
    snapshot = await getHarryRoutineCalendar(createAdminClient(), user.id)
  } catch {
    loadFailed = true
  }

  return (
    <RoutineCalendar
      today={mountainDateKey(new Date())}
      ownerId={user.id}
      snapshot={snapshot}
      loadFailed={loadFailed}
    />
  )
}
