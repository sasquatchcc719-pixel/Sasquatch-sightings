import { redirect } from 'next/navigation'
import { getUserWithRole } from '@/lib/auth'
import { getHarryRuleLibrary } from '@/lib/harry/rules-store'
import { createAdminClient } from '@/supabase/server'
import { RuleLibrary } from './rule-library'

export const metadata = { title: 'Harry · Rules' }

export default async function HarryRulesPage() {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')

  let library = null
  let loadFailed = false
  try {
    library = await getHarryRuleLibrary(createAdminClient(), user.id)
  } catch {
    loadFailed = true
  }
  return <RuleLibrary library={library} loadFailed={loadFailed} />
}
