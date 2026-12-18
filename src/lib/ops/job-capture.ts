export const JOB_CAPTURE_BUCKET = 'job-capture'
export const PRE_EXISTING_DAMAGE_BUCKET = 'job-pre-existing-damage'
export const JOB_CAPTURE_PHOTO_MAX_BYTES = 50_000_000
export const JOB_CAPTURE_VIDEO_MAX_BYTES = 1_000_000_000
export const JOB_CAPTURE_VIDEO_LIMIT = `${JOB_CAPTURE_VIDEO_MAX_BYTES / 1_000_000_000} GB`

export function jobCaptureMaxBytes(mime: string) {
  return mime.startsWith('video/')
    ? JOB_CAPTURE_VIDEO_MAX_BYTES
    : JOB_CAPTURE_PHOTO_MAX_BYTES
}

const extensions: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
}

const preferredExtension: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
}

export const JOB_CAPTURE_ACCEPT = [
  ...Object.keys(preferredExtension),
  'video/mov',
  'video/x-m4v',
  ...Object.keys(extensions).map((extension) => '.' + extension),
].join(',')

export const PRE_EXISTING_DAMAGE_ACCEPT = [
  ...Object.keys(preferredExtension).filter((mime) =>
    mime.startsWith('image/'),
  ),
  ...Object.entries(extensions).flatMap(([extension, mime]) =>
    mime.startsWith('image/') ? ['.' + extension] : [],
  ),
].join(',')

export type JobCaptureMedia = {
  name: string
  label: string
  kind: 'photo' | 'video'
  createdAt: string
}

export function jobCaptureMime(name: string, reported: string): string | null {
  const mime = reported.trim().toLowerCase()
  if (mime === 'video/mov') return 'video/quicktime'
  if (mime === 'video/x-m4v') return 'video/mp4'
  if (mime && mime !== 'application/octet-stream') {
    return Object.hasOwn(preferredExtension, mime) ? mime : null
  }
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return Object.hasOwn(extensions, extension) ? extensions[extension] : null
}

export function jobCaptureObjectName(
  id: string,
  fileName: string,
  mime: string,
) {
  const base = fileName.replace(/\.[^.]+$/, '')
  const readable = base
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return `${id}-${readable || 'capture'}.${preferredExtension[mime]}`
}

export function isJobCaptureObjectName(name: string) {
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-[a-zA-Z0-9_-]{1,80}\.(jpg|png|webp|heic|heif|mp4|mov|webm)$/.test(
    name,
  )
}

export function jobCaptureEndpoint(appointmentId: string) {
  return `/api/admin/ops/appointments/${appointmentId}/capture`
}

export function preExistingDamageEndpoint(appointmentId: string) {
  return `/api/admin/ops/appointments/${appointmentId}/pre-existing-damage`
}
