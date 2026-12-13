import type { createAdminClient } from '@/supabase/server'
import type { z } from 'zod'

type Db = ReturnType<typeof createAdminClient>
type Section = 'rules' | 'activity'

export async function getHarryDashboardSnapshot<T>(
  db: Db,
  owner: string,
  section: Section,
  schema: z.ZodType<T>,
) {
  const { data, error } = await db
    .from('harry_dashboard_snapshots')
    .select('synced_at, payload')
    .eq('owner_user_id', owner)
    .eq('section', section)
    .maybeSingle()
  if (error) throw error
  return data
    ? { syncedAt: String(data.synced_at), data: schema.parse(data.payload) }
    : null
}

export async function saveHarryDashboardSnapshot(
  db: Db,
  owner: string,
  section: Section,
  observedAt: string,
  payload: object,
  coverageNote?: string,
) {
  if (Date.parse(observedAt) > Date.now() + 5 * 60_000)
    throw new Error('Use the actual collection time.')
  if (Buffer.byteLength(JSON.stringify(payload)) > 500_000)
    throw new Error('The snapshot exceeds 500 KB.')
  const { data, error } =
    coverageNote && section === 'activity'
      ? await db.rpc('save_harry_activity_coverage', {
          p_owner: owner,
          p_observed_at: observedAt,
          p_activity: payload,
          p_coverage_note: coverageNote,
        })
      : await db.rpc('save_harry_dashboard_snapshot', {
          p_owner: owner,
          p_section: section,
          p_observed_at: observedAt,
          p_payload: payload,
        })
  if (error) throw error
  return typeof data === 'string' ? data : null
}
