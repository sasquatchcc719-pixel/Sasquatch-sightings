import type { createAdminClient } from '@/supabase/server'
import {
  isJobCaptureObjectName,
  JOB_CAPTURE_BUCKET,
  jobCaptureMime,
  type JobCaptureMedia,
} from './job-capture'

type AdminClient = ReturnType<typeof createAdminClient>

export const JOB_CAPTURE_OFFICE_ROLES = [
  'admin',
  'owner',
  'dispatcher',
  'marketing',
] as const
export const JOB_CAPTURE_URL_SECONDS = 15 * 60

export function jobCaptureBucket(supabase: AdminClient) {
  return supabase.storage.from(JOB_CAPTURE_BUCKET)
}

export async function loadJobCaptureMedia(
  supabase: AdminClient,
  appointmentId: string,
): Promise<JobCaptureMedia[]> {
  const bucket = jobCaptureBucket(supabase)
  const media: JobCaptureMedia[] = []
  const limit = 100

  for (let offset = 0; ; offset += limit) {
    const { data, error } = await bucket.list(appointmentId, {
      limit,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    })
    if (error) throw error
    for (const file of data) {
      if (!file.id || !isJobCaptureObjectName(file.name)) continue
      const reportedMime = file.metadata?.mimetype
      const mime = jobCaptureMime(
        file.name,
        typeof reportedMime === 'string' ? reportedMime : '',
      )
      if (!mime) continue
      media.push({
        name: file.name,
        label: file.name.slice(37),
        kind: mime.startsWith('video/') ? 'video' : 'photo',
        createdAt: file.created_at,
      })
    }
    if (data.length < limit) break
  }

  return media.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function jobCaptureUploadUrl(serviceUrl: string) {
  const url = new URL(serviceUrl)
  if (/^[a-z0-9]+\.supabase\.co$/.test(url.hostname)) {
    url.hostname = url.hostname.replace('.supabase.co', '.storage.supabase.co')
  }
  return new URL('/storage/v1/upload/resumable/sign', url).toString()
}
