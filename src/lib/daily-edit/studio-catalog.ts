import { DAILY_EDITS_TABLE } from './shared'
import type { EditDb, EditRow } from './store'

export async function listStudioEdits(
  db: EditDb,
  offset: number,
  limit: number,
  viewTrash = false,
) {
  const query = db
    .from(DAILY_EDITS_TABLE)
    .select('id, project_title, service_date, status, requested_at')
    .order('requested_at', { ascending: false })
    .order('id', { ascending: false })
  if (viewTrash) query.not('studio_deleted_at', 'is', null)
  else query.is('studio_deleted_at', null)
  const { data, error } = await query.range(offset, offset + limit)
  if (error) throw error
  const rows = data as Pick<
    EditRow,
    'id' | 'project_title' | 'service_date' | 'status' | 'requested_at'
  >[]
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit }
}
