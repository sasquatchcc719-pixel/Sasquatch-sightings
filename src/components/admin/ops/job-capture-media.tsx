'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Film, ImageIcon, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  JOB_CAPTURE_ACCEPT,
  JOB_CAPTURE_VIDEO_LIMIT,
  JOB_CAPTURE_BUCKET,
  PRE_EXISTING_DAMAGE_ACCEPT,
  PRE_EXISTING_DAMAGE_BUCKET,
  jobCaptureMaxBytes,
  jobCaptureEndpoint,
  jobCaptureMime,
  preExistingDamageEndpoint,
  type JobCaptureMedia,
} from '@/lib/ops/job-capture'

type Capture = { media: JobCaptureMedia[]; permissionAt?: string | null }
type UploadItem = { file: File; id: string }
type UploadTicket =
  | { alreadyUploaded: true }
  | { path: string; token: string; mime: string; uploadUrl: string }

async function captureRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init })
  const body = await response.json()
  if (!response.ok) {
    throw new Error(
      typeof body.error === 'string'
        ? body.error
        : 'Job capture request failed',
    )
  }
  return body as T
}

async function uploadCapture(
  file: File,
  ticket: Exclude<UploadTicket, { alreadyUploaded: true }>,
  bucket: string,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
) {
  const { Upload } = await import('tus-js-client')
  if (signal.aborted) throw new DOMException('Upload cancelled', 'AbortError')
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve()
    }
    const abort = () => {
      void upload.abort().catch(() => {})
      finish(new DOMException('Upload cancelled', 'AbortError'))
    }

    const upload = new Upload(file, {
      endpoint: ticket.uploadUrl,
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        'x-signature': ticket.token,
      },
      metadata: {
        bucketName: bucket,
        objectName: ticket.path,
        contentType: ticket.mime,
        cacheControl: '0',
      },
      chunkSize: 6 * 1024 * 1024,
      retryDelays: [0, 1000, 3000, 5000],
      removeFingerprintOnSuccess: true,
      fingerprint: async () =>
        bucket === JOB_CAPTURE_BUCKET
          ? `sightings-capture:${ticket.path}`
          : `sightings-pre-existing-damage:${ticket.path}`,
      onProgress: (uploaded, total) =>
        onProgress(Math.round((uploaded / total) * 100)),
      onError: (error) =>
        finish(
          'originalResponse' in error &&
            error.originalResponse?.getStatus() === 413
            ? new Error(
                'Storage rejected the file size. Choose a smaller file.',
              )
            : error,
        ),
      onSuccess: () => finish(),
    })
    signal.addEventListener('abort', abort, { once: true })
    void upload
      .findPreviousUploads()
      .then((previous) => {
        if (signal.aborted) return
        if (previous[0]) upload.resumeFromPreviousUpload(previous[0])
        upload.start()
      })
      .catch(finish)
  })
}

export function JobCaptureMediaCard({
  appointmentId,
  purpose = 'job-capture',
  showMarketingPermission = true,
}: {
  appointmentId: string
  purpose?: 'job-capture' | 'pre-existing-damage'
  showMarketingPermission?: boolean
}) {
  const damage = purpose === 'pre-existing-damage'
  const endpoint = damage
    ? preExistingDamageEndpoint(appointmentId)
    : jobCaptureEndpoint(appointmentId)
  const bucket = damage ? PRE_EXISTING_DAMAGE_BUCKET : JOB_CAPTURE_BUCKET
  const picker = useRef<HTMLInputElement>(null)
  const activeUpload = useRef<AbortController | null>(null)
  const [capture, setCapture] = useState<Capture | null>(null)
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const [progress, setProgress] = useState<{
    current: number
    total: number
    percent: number
  } | null>(null)
  const [failed, setFailed] = useState<UploadItem[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const result = await captureRequest<Capture>(endpoint, { signal })
        if (!signal?.aborted) setCapture(result)
      } catch (error) {
        if (!signal?.aborted) {
          setError(
            error instanceof Error
              ? error.message
              : 'Could not load job capture',
          )
        }
      }
    },
    [endpoint],
  )

  useEffect(() => {
    const request = new AbortController()
    void load(request.signal)
    return () => {
      request.abort()
      activeUpload.current?.abort()
      activeUpload.current = null
    }
  }, [load])

  async function uploadFiles(items: UploadItem[], warning?: string) {
    if (items.length === 0 || activeUpload.current) return
    const request = new AbortController()
    activeUpload.current = request
    const unsuccessful: UploadItem[] = []
    const messages = warning ? [warning] : []
    setError(null)

    try {
      for (const [index, item] of items.entries()) {
        if (request.signal.aborted) return
        const current = index + 1
        setProgress({ current, total: items.length, percent: 0 })
        try {
          const ticket = await captureRequest<UploadTicket>(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: request.signal,
            body: JSON.stringify({
              uploadId: item.id,
              fileName: item.file.name,
              mimeType: item.file.type,
              bytes: item.file.size,
            }),
          })
          if (!('alreadyUploaded' in ticket)) {
            await uploadCapture(
              item.file,
              ticket,
              bucket,
              request.signal,
              (percent) =>
                setProgress({ current, total: items.length, percent }),
            )
          }
        } catch (err) {
          unsuccessful.push(item)
          const message =
            err instanceof Error && !('originalRequest' in err)
              ? err.message
              : 'Upload interrupted. Try again.'
          messages.push(`${item.file.name}: ${message}`)
        }
      }
      if (request.signal.aborted) return
      setFailed((previous) =>
        previous.filter((item) => !items.includes(item)).concat(unsuccessful),
      )
      if (messages.length) setError(messages.join(' '))
      await load(request.signal)
    } finally {
      if (activeUpload.current === request) {
        activeUpload.current = null
        setProgress(null)
      }
    }
  }

  async function savePermission(confirmed: boolean) {
    setPermissionBusy(true)
    setError(null)
    try {
      const result = await captureRequest<{ permissionAt: string | null }>(
        endpoint,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmed }),
        },
      )
      setCapture(
        (current) =>
          current && { ...current, permissionAt: result.permissionAt },
      )
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not save permission',
      )
    } finally {
      setPermissionBusy(false)
    }
  }

  async function removeFile(file: JobCaptureMedia) {
    const section = damage ? 'pre-existing damage' : 'job capture'
    if (!window.confirm(`Remove ${file.label} from ${section}?`)) return
    setRemoving(file.name)
    setError(null)
    try {
      await captureRequest(
        `${endpoint}?file=${encodeURIComponent(file.name)}`,
        { method: 'DELETE' },
      )
      setCapture(
        (current) =>
          current && {
            ...current,
            media: current.media.filter((media) => media.name !== file.name),
          },
      )
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not remove this file',
      )
    } finally {
      setRemoving(null)
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {damage ? (
            <h3 className="text-lg font-semibold">Pre-existing damage</h3>
          ) : (
            <h4 className="font-medium">Photos &amp; video</h4>
          )}
          <p className="text-muted-foreground text-sm">
            {damage
              ? 'Private job documentation for damage already present at this visit. Photos up to 50 MB.'
              : `Private source files for the daily edit. Photos up to 50 MB. MOV, MP4, M4V or WebM videos up to ${JOB_CAPTURE_VIDEO_LIMIT} each.`}
          </p>
        </div>
        <input
          ref={picker}
          type="file"
          multiple
          accept={damage ? PRE_EXISTING_DAMAGE_ACCEPT : JOB_CAPTURE_ACCEPT}
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            const valid: UploadItem[] = []
            const warnings: string[] = []
            for (const file of files) {
              const mime = jobCaptureMime(file.name, file.type)
              if (!mime || (damage && !mime.startsWith('image/'))) {
                warnings.push(
                  `${file.name}: Unsupported format. ${damage ? 'Choose a photo.' : 'Choose a photo or a MOV, MP4, M4V or WebM video.'}`,
                )
              } else if (!file.size) {
                warnings.push(`${file.name}: This file is empty.`)
              } else if (file.size > jobCaptureMaxBytes(mime)) {
                const limit = mime.startsWith('video/')
                  ? JOB_CAPTURE_VIDEO_LIMIT
                  : '50 MB'
                warnings.push(
                  `${file.name} is ${Math.ceil(file.size / 1_000_000)} MB. Choose a file up to ${limit}.`,
                )
              } else {
                valid.push({ file, id: crypto.randomUUID() })
              }
            }
            const warning = warnings.join(' ')
            if (valid.length) void uploadFiles(valid, warning)
            else if (warning) setError(warning)
          }}
        />
        <Button
          type="button"
          variant="outline"
          className={damage ? 'min-h-11 w-full sm:w-auto' : undefined}
          disabled={Boolean(progress) || permissionBusy || Boolean(removing)}
          onClick={() => picker.current?.click()}
        >
          <Camera aria-hidden="true" />
          {damage ? 'Add damage photos' : 'Add photos or video'}
        </Button>
      </div>
      {progress && (
        <p
          className="text-muted-foreground flex items-center gap-2 text-sm"
          role="status"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Uploading {progress.current} of {progress.total} · {progress.percent}
          %. Keep this page open while it uploads.
        </p>
      )}
      {error && (
        <p className="text-destructive text-sm break-words" role="alert">
          {error}
        </p>
      )}
      {failed.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={Boolean(progress) || permissionBusy || Boolean(removing)}
          onClick={() => void uploadFiles(failed)}
        >
          Retry {failed.length === 1 ? 'upload' : `${failed.length} uploads`}
        </Button>
      )}
      {capture && (
        <>
          {capture.media.length > 0 && (
            <ul className="border-border/60 divide-border/60 divide-y rounded-lg border">
              {capture.media.map((file) => {
                const Icon = file.kind === 'video' ? Film : ImageIcon
                return (
                  <li
                    key={file.name}
                    className="flex items-center gap-2 px-3 py-2 text-sm"
                  >
                    <Icon
                      className="text-muted-foreground size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <a
                      href={`${endpoint}?view=${encodeURIComponent(file.name)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="min-w-0 flex-1 truncate underline-offset-4 hover:underline"
                      title={file.label}
                    >
                      {file.label}
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={damage ? 'size-11' : undefined}
                      aria-label={`Remove ${file.label}`}
                      disabled={
                        Boolean(removing) || Boolean(progress) || permissionBusy
                      }
                      onClick={() => void removeFile(file)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
          {damage && capture.media.length === 0 && (
            <p className="text-muted-foreground text-sm">
              No damage photos added.
            </p>
          )}
          {!damage && showMarketingPermission && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4"
                disabled={
                  permissionBusy || Boolean(progress) || Boolean(removing)
                }
                checked={Boolean(capture.permissionAt)}
                onChange={(event) => void savePermission(event.target.checked)}
              />
              <span>
                Customer permission for marketing use confirmed
                <span className="text-muted-foreground block text-xs">
                  Permission unlocks downloads in Daily capture. Review for
                  identifying details before using a file.
                </span>
              </span>
            </label>
          )}
        </>
      )}
    </section>
  )
}
