import { studioFiles } from './studio'
import type { EditSelection } from './studio-shared'
import { framingBounds } from './framing'
import type { createAdminClient } from '@/supabase/server'
import { loadJobCaptureMedia } from '@/lib/ops/job-capture.server'
import { DAILY_EDITS_TABLE } from './shared'
import type {
  DailyEditStatus,
  DailyEditView,
  EditPlan,
  EditSource,
  OrganicPosts,
} from './shared'

export type EditDb = ReturnType<typeof createAdminClient>
export type { EditSource } from './shared'

export type EditRow = {
  service_date: string | null
  id?: string
  project_title?: string | null
  studio_deleted_at?: string | null
  studio_service_dates?: string[]
  revision: string
  version: number
  status: DailyEditStatus
  requested_by: string
  requested_at: string
  claim_expires_at: string | null
  revision_note: string | null
  layout_override: EditPlan['layout'] | null
  remove_music: boolean
  music_slot: number | null
  plan: EditPlan | null
  sources: EditSource[]
  artifact: string | null
  message: string | null
  approved_at: string | null
  approved_by: string | null
  posts: OrganicPosts
}

export { DAILY_EDITS_TABLE } from './shared'

export async function getDailyEdit(db: EditDb, date: string) {
  const { data, error } = await db
    .from(DAILY_EDITS_TABLE)
    .select('*')
    .eq('service_date', date)
    .maybeSingle()
  if (error) throw error
  return data as EditRow | null
}

export async function getStudioEdit(
  db: EditDb,
  project: string,
  options: { includeTrash?: boolean } = {},
) {
  const query = db
    .from(DAILY_EDITS_TABLE)
    .select('*')
    .eq('id', project)
    .is('service_date', null)
  if (!options.includeTrash) query.is('studio_deleted_at', null)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return data as EditRow | null
}

export function getSelectedEdit(db: EditDb, selection: EditSelection) {
  return selection.date !== undefined
    ? getDailyEdit(db, selection.date)
    : getStudioEdit(db, selection.project)
}

export function editStorageKey(row: EditRow) {
  return row.service_date ?? `studio/${row.id}`
}

export async function updateDailyEdit(
  db: EditDb,
  row: EditRow,
  patch: Partial<EditRow>,
) {
  const update = db
    .from(DAILY_EDITS_TABLE)
    .update({ ...patch, version: row.version + 1 })
  const selected = row.service_date
    ? update.eq('service_date', row.service_date)
    : update.eq('id', row.id!).is('service_date', null)
  const { data, error } = await selected
    .eq('version', row.version)
    .select('*')
    .maybeSingle()
  if (error) throw error
  return data as EditRow | null
}

export function isWorking(row: EditRow) {
  return (
    row.status === 'queued' ||
    (row.status === 'processing' &&
      Date.parse(row.claim_expires_at ?? '') > Date.now())
  )
}

type Relation<T> = T | T[] | null
function first<T>(value: Relation<T>): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value
}

export async function dailyEditInputs(db: EditDb, date: string) {
  const { data, error } = await db
    .from('ops_appointments')
    .select(
      'id, ops_invoices!inner(id), ops_job_field_notes(note), ops_job_capture_permissions!inner(confirmed_at)',
    )
    .eq('appointment_date', date)
    .eq('kind', 'service')
    .not('ops_job_capture_permissions.confirmed_at', 'is', null)
    .order('start_time')
    .order('id')
  if (error) throw error

  return Promise.all(
    data.flatMap((job) => {
      const permissionAt = first(job.ops_job_capture_permissions)?.confirmed_at
      if (!permissionAt) return []
      return [
        loadJobCaptureMedia(db, job.id).then((media) => ({
          note:
            first(job.ops_job_field_notes)?.note?.trim().slice(0, 1600) ?? '',
          sources: media.map(
            ({
              name,
              kind,
            }): Extract<EditSource, { appointmentId: string }> => ({
              appointmentId: job.id,
              permissionAt,
              file: name,
              kind,
            }),
          ),
        })),
      ]
    }),
  )
}

export async function sourcesStillCleared(
  db: EditDb,
  date: string,
  sources: EditSource[],
) {
  if (!sources.length || !sources.every((source) => !!source.appointmentId))
    return false
  const ids = [...new Set(sources.map((source) => source.appointmentId!))]
  const { data, error } = await db
    .from('ops_appointments')
    .select(
      'id, ops_job_capture_permissions!inner(confirmed_at), ops_invoices!inner(id)',
    )
    .eq('appointment_date', date)
    .eq('kind', 'service')
    .in('id', ids)
  if (error) throw error
  const permissions = new Map(
    data.map((job) => [
      job.id,
      first(job.ops_job_capture_permissions)?.confirmed_at,
    ]),
  )
  if (
    sources.some(
      (source) =>
        permissions.get(source.appointmentId!) !== source.permissionAt,
    )
  )
    return false

  const entries = await Promise.all(
    ids.map(async (id) => [id, await loadJobCaptureMedia(db, id)] as const),
  )
  const media = new Map(entries)
  return sources.every((source) =>
    media
      .get(source.appointmentId!)
      ?.some((file) => file.name === source.file && file.kind === source.kind),
  )
}

export async function editSourcesStillCleared(
  db: EditDb,
  row: EditRow,
  sources = row.sources,
) {
  if (row.service_date)
    return sourcesStillCleared(db, row.service_date, sources)
  if (!row.id || !sources.length) return false
  const uploads: EditSource[] = []
  const jobs = new Map<string, EditSource[]>()
  for (const source of sources) {
    if (source.projectId === row.id) {
      uploads.push(source)
    } else if (
      source.appointmentId &&
      source.serviceDate &&
      row.studio_service_dates?.includes(source.serviceDate)
    ) {
      const grouped = jobs.get(source.serviceDate) ?? []
      grouped.push(source)
      jobs.set(source.serviceDate, grouped)
    } else {
      return false
    }
  }
  const [files, ...clearance] = await Promise.all([
    uploads.length ? studioFiles(db, row.id) : [],
    ...[...jobs].map(([date, grouped]) =>
      sourcesStillCleared(db, date, grouped),
    ),
  ])
  return (
    clearance.every(Boolean) &&
    uploads.every((source) =>
      files.some(
        (file) => file.file === source.file && file.kind === source.kind,
      ),
    )
  )
}

// Read the notes for the jobs used by this cut, plus the clip numbers they describe.
export async function draftFieldNotes(
  db: EditDb,
  row: Pick<EditRow, 'service_date' | 'plan' | 'sources'>,
): Promise<{ note: string; clips: number[] }[]> {
  if (!row.plan || !row.sources.length) return []
  if (!row.service_date) {
    const dates = [
      ...new Set(
        row.sources.flatMap(({ serviceDate }) =>
          serviceDate ? [serviceDate] : [],
        ),
      ),
    ]
    const notes = await Promise.all(
      dates.map((date) =>
        draftFieldNotes(db, {
          ...row,
          service_date: date,
        }),
      ),
    )
    return notes.flat()
  }
  const permissions = new Map(
    row.sources.flatMap(({ appointmentId, permissionAt, serviceDate }) =>
      appointmentId && (!serviceDate || serviceDate === row.service_date)
        ? [[appointmentId, permissionAt] as const]
        : [],
    ),
  )
  const { data, error } = await db
    .from('ops_appointments')
    .select(
      'id, ops_job_field_notes(note), ops_job_capture_permissions!inner(confirmed_at)',
    )
    .eq('appointment_date', row.service_date)
    .eq('kind', 'service')
    .in('id', [...permissions.keys()])
  if (error) throw error
  const { shots } = row.plan
  return data.flatMap((job) => {
    const permissionAt = first(job.ops_job_capture_permissions)?.confirmed_at
    const note = first(job.ops_job_field_notes)?.note?.trim().slice(0, 1600)
    if (!note || !permissionAt || permissions.get(job.id) !== permissionAt)
      return []
    const clips = shots.flatMap(({ asset }, index) =>
      row.sources[asset]?.appointmentId === job.id ? [index + 1] : [],
    )
    return clips.length ? [{ note, clips }] : []
  })
}

export async function dailyEditView(
  db: EditDb,
  row: EditRow | null,
): Promise<DailyEditView | null> {
  if (!row) return null
  const { revision, status, message, posts, plan } = row
  if (
    (status === 'review' || status === 'approved') &&
    !(await editSourcesStillCleared(db, row))
  ) {
    return {
      revision,
      status: 'held',
      plan: null,
      retryable: false,
      message:
        'Source media or customer permission changed. Generate a fresh draft from cleared material.',
      posts,
    }
  }
  const preview = status === 'review' || status === 'approved'
  return {
    revision,
    status,
    message,
    posts,
    retryable: status === 'processing' && !isWorking(row),
    canUndo: !!plan?.undo && (status === 'review' || status === 'failed'),
    ...(preview && plan?.change && { change: plan.change }),
    plan:
      preview && plan
        ? {
            decision: plan.decision,
            ...(plan.manual && { manual: true }),
            layout: plan.layout,
            frames: plan.frames ?? [],
            dissolves: plan.dissolves ?? [],
            timedText: plan.timedText ?? [],
            ...(plan.voiceover && {
              voiceover: {
                script: plan.voiceover.script,
                voice: plan.voiceover.voice,
                at: plan.voiceover.at,
                duration: plan.voiceover.take?.duration,
              },
            }),
            clipEffects: plan.clipEffects ?? [],
            cutaway: plan.cutaway ?? null,
            hasThumbnails: plan.hasThumbnails ?? false,
            hasYouTubeCovers: plan.hasYouTubeCovers ?? false,
            brandCharacter: plan.brandCharacter ?? false,
            thumbnailBrief: plan.thumbnailBrief ?? '',
            nanoBananaCovers: plan.nanoBananaCovers ?? [],
            shots:
              plan.decision === 'video'
                ? plan.shots.map(({ asset, start, end }, index) => ({
                    clip: index + 1,
                    start,
                    end,
                    sourceDuration: row.sources[asset]?.duration,
                  }))
                : [],
            musicMuted: row.remove_music,
            musicTrack: plan.track,
            musicStart: plan.musicStart ?? 0,
            ...framingBounds(plan.shots),
            hook: plan.hook,
            takeaway: plan.takeaway,
            caption: plan.caption,
          }
        : null,
  }
}
