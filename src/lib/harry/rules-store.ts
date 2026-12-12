import type { createAdminClient } from '@/supabase/server'
import { harryRules, type HarryRule } from './rules'
import {
  getHarryDashboardSnapshot,
  saveHarryDashboardSnapshot,
} from './dashboard-store'

type Db = ReturnType<typeof createAdminClient>

export async function getHarryRuleLibrary(db: Db, owner: string) {
  const snapshot = await getHarryDashboardSnapshot(
    db,
    owner,
    'rules',
    harryRules,
  )
  return snapshot ? { syncedAt: snapshot.syncedAt, rules: snapshot.data } : null
}

export async function saveHarryRuleLibrary(
  db: Db,
  owner: string,
  observedAt: string,
  rules: HarryRule[],
) {
  return saveHarryDashboardSnapshot(db, owner, 'rules', observedAt, rules)
}
