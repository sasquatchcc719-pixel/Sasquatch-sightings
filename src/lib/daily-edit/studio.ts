import { randomUUID } from 'node:crypto'
import type { EditDb, EditRow } from './store'
import { DAILY_EDITS_TABLE } from './shared'
import {
  studioContentType,
  studioInput,
  studioInputsBucket,
  studioMaximumBytes,
  studioMaximumFiles,
  studioTitle,
  type StudioFile,
} from './studio-shared'
import { z } from 'zod'

export async function listStudioProjects(db: EditDb) {
  const { data, error } = await db
    .from(DAILY_EDITS_TABLE)
    .select('id, project_title, status, revision, requested_at, approved_at')
    .is('service_date', null)
    .is('studio_deleted_at', null)
    .order('requested_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data as Pick<
    EditRow,
    | 'id'
    | 'project_title'
    | 'status'
    | 'revision'
    | 'requested_at'
    | 'approved_at'
  >[]
}

export async function createStudioProject(
  db: EditDb,
  title: string,
  actor: string,
) {
  const { data, error } = await db
    .from(DAILY_EDITS_TABLE)
    .insert({
      project_title: studioTitle.parse(title),
      status: 'held',
      requested_by: actor,
    })
    .select('id, project_title, revision')
    .single()
  if (error) throw error
  return data as { id: string; project_title: string; revision: string }
}

export async function studioFiles(
  db: EditDb,
  project: string,
): Promise<StudioFile[]> {
  const { data, error } = await db.storage
    .from(studioInputsBucket)
    .list(project, {
      limit: 100,
      sortBy: { column: 'created_at', order: 'asc' },
    })
  if (error) throw error
  return data.flatMap(({ name, id, metadata }) => {
    const mime = studioContentType(name)
    if (
      !z.uuid().safeParse(name.slice(0, 36)).success ||
      name[36] !== '-' ||
      !id ||
      !mime ||
      metadata?.mimetype !== mime ||
      !Number.isSafeInteger(metadata?.size) ||
      metadata.size <= 0 ||
      metadata.size > studioMaximumBytes
    )
      return []
    return [
      {
        file: name,
        name: name.slice(37),
        kind: mime.startsWith('image/') ? 'photo' : 'video',
      },
    ]
  })
}

export async function prepareStudioUpload(
  db: EditDb,
  project: EditRow,
  input: z.infer<typeof studioInput>,
) {
  const { name } = studioInput.parse(input)
  const contentType = studioContentType(name)
  if (!project.id || project.service_date || !contentType) return null
  if ((await studioFiles(db, project.id)).length >= studioMaximumFiles)
    return null
  const safeName = name.replace(/[^A-Za-z0-9._ -]/g, '_')
  const { data, error } = await db.storage
    .from(studioInputsBucket)
    .createSignedUploadUrl(`${project.id}/${randomUUID()}-${safeName}`, {
      upsert: false,
    })
  if (error) throw error
  return { url: data.signedUrl, contentType, method: 'PUT' as const }
}
