import { z } from 'zod'
import type { createAdminClient } from '@/supabase/server'
import {
  isJobCaptureObjectName,
  JOB_CAPTURE_BUCKET,
  JOB_CAPTURE_VIDEO_MAX_BYTES,
  PRE_EXISTING_DAMAGE_BUCKET,
  jobCaptureMime,
  jobCaptureObjectName,
  type JobCaptureMedia,
} from './job-capture'

type AdminClient = ReturnType<typeof createAdminClient>
type CaptureBucket = ReturnType<typeof jobCaptureBucket>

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

export function loadJobCaptureMedia(
  supabase: AdminClient,
  appointmentId: string,
) {
  return listCaptureMedia(jobCaptureBucket(supabase), appointmentId)
}

export function preExistingDamageBucket(supabase: AdminClient) {
  return supabase.storage.from(PRE_EXISTING_DAMAGE_BUCKET)
}

export async function loadPreExistingDamage(
  supabase: AdminClient,
  appointmentId: string,
) {
  const media = await listCaptureMedia(
    preExistingDamageBucket(supabase),
    appointmentId,
  )
  return media.filter(({ kind }) => kind === 'photo')
}

async function listCaptureMedia(
  bucket: CaptureBucket,
  appointmentId: string,
): Promise<JobCaptureMedia[]> {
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

export const captureUploadRequest = z.object({
  uploadId: z.uuid(),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().max(100),
  bytes: z.number().int().positive().max(JOB_CAPTURE_VIDEO_MAX_BYTES),
})

export async function prepareCaptureUpload(
  bucket: CaptureBucket,
  appointmentId: string,
  { uploadId, fileName, bytes }: z.infer<typeof captureUploadRequest>,
  mime: string,
) {
  const path = `${appointmentId}/${jobCaptureObjectName(uploadId, fileName, mime)}`
  const existing = await bucket.info(path)
  if (existing.data) {
    const size = existing.data.size ?? existing.data.metadata?.size
    return Number(size) === bytes ? { alreadyUploaded: true } : null
  }
  if (
    existing.error &&
    existing.error.status !== 404 &&
    existing.error.statusCode !== '404'
  ) {
    throw existing.error
  }
  const { data, error } = await bucket.createSignedUploadUrl(path)
  if (error) throw error
  return {
    path: data.path,
    token: data.token,
    mime,
    uploadUrl: jobCaptureUploadUrl(process.env.NEXT_PUBLIC_SUPABASE_URL!),
  }
}

export function jobCaptureUploadUrl(serviceUrl: string) {
  const url = new URL(serviceUrl)
  if (/^[a-z0-9]+\.supabase\.co$/.test(url.hostname)) {
    url.hostname = url.hostname.replace('.supabase.co', '.storage.supabase.co')
  }
  return new URL('/storage/v1/upload/resumable/sign', url).toString()
}
