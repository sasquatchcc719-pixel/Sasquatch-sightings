import { framingBounds } from './framing'
import type { createAdminClient } from '@/supabase/server'
import { loadJobCaptureMedia } from '@/lib/ops/job-capture.server'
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
  service_date: string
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

export const DAILY_EDITS_TABLE = 'ops_daily_edits'

export async function getDailyEdit(db: EditDb, date: string) {
  const { data, error } = await db
    .from(DAILY_EDITS_TABLE)
    .select('*')
    .eq('service_date', date)
    .maybeSingle()
  if (error) throw error
  return data as EditRow | null
}

export async function updateDailyEdit(
  db: EditDb,
  row: EditRow,
  patch: Partial<EditRow>,
) {
  const { data, error } = await db
    .from(DAILY_EDITS_TABLE)
    .update({ ...patch, version: row.version + 1 })
    .eq('service_date', row.service_date)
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
            ({ name, kind }): EditSource => ({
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
  if (!sources.length) return false
  const ids = [...new Set(sources.map((source) => source.appointmentId))]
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
      (source) => permissions.get(source.appointmentId) !== source.permissionAt,
    )
  )
    return false

  const entries = await Promise.all(
    ids.map(async (id) => [id, await loadJobCaptureMedia(db, id)] as const),
  )
  const media = new Map(entries)
  return sources.every((source) =>
    media
      .get(source.appointmentId)
      ?.some((file) => file.name === source.file && file.kind === source.kind),
  )
}

// Read the notes for the jobs used by this cut, plus the clip numbers they describe.
export async function draftFieldNotes(
  db: EditDb,
  row: Pick<EditRow, 'service_date' | 'plan' | 'sources'>,
) {
  if (!row.plan || !row.sources.length) return []
  const permissions = new Map(
    row.sources.map(({ appointmentId, permissionAt }) => [
      appointmentId,
      permissionAt,
    ]),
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
    !(await sourcesStillCleared(db, row.service_date, row.sources))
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
