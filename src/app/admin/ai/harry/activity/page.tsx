import { redirect } from 'next/navigation'
import { getUserWithRole } from '@/lib/auth'
import { harryActivity } from '@/lib/harry/activity'
import { getHarryDashboardSnapshot } from '@/lib/harry/dashboard-store'
import { createAdminClient } from '@/supabase/server'
import { ActivityDashboard } from './activity-dashboard'

export const metadata = { title: 'Harry · Activity' }

export default async function HarryActivityPage() {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')

  let snapshot = null
  let loadFailed = false
  try {
    snapshot = await getHarryDashboardSnapshot(
      createAdminClient(),
      user.id,
      'activity',
      harryActivity,
    )
  } catch {
    loadFailed = true
  }
  return <ActivityDashboard snapshot={snapshot} loadFailed={loadFailed} />
}
