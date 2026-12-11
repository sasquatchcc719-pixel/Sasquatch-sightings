'use client'

import { useRouter } from 'next/navigation'
import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { CalendarDays, FileVideo, ImageIcon, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import {
  studioContentType,
  studioMediaEndpoint,
  studioMaximumBytes,
  studioMaximumFiles,
  studioUrl,
  type StudioFile,
} from '@/lib/daily-edit/studio-shared'

async function send(body: object) {
  const response = await fetch(studioMediaEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

export function StudioProjectCreate() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const title =
        String(new FormData(event.currentTarget).get('title') ?? '').trim() ||
        'Untitled video'
      const result = await send({ action: 'create', title })
      router.push(studioUrl({ project: result.id }))
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not create the project.',
      )
      setBusy(false)
    }
  }

  return (
    <form onSubmit={create} className="mt-auto space-y-2">
      <label htmlFor="studio-project-title" className="text-sm font-medium">
        Project name{' '}
        <span className="text-muted-foreground font-normal">(optional)</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="studio-project-title"
          name="title"
          placeholder="e.g. How we clean an area rug"
          className="min-w-44 flex-1"
          maxLength={100}
        />
        <Button type="submit" disabled={busy}>
          {busy ? 'Opening…' : 'Open blank editor'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </form>
  )
}

export function StudioUploads({
  project,
  files,
  activeFile,
  selectFile,
  preview,
  serviceDates = [],
}: {
  project: string
  files: StudioFile[]
  activeFile?: string
  selectFile: (file: string) => void
  preview?: ReactNode
  serviceDates?: string[]
}) {
  const router = useRouter()
  const picker = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [jobDate, setJobDate] = useState(() => mountainDateKey(new Date()))
  const [adding, setAdding] = useState(false)
  const uploads = files.filter(({ serviceDate }) => !serviceDate).length

  async function attachJobFootage() {
    setAdding(true)
    setError('')
    try {
      await send({ action: 'attach-job-footage', project, date: jobDate })
      router.refresh()
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not add job footage.',
      )
    } finally {
      setAdding(false)
    }
  }

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    void uploadFiles(Array.from(input.files ?? []))
    input.value = ''
  }

  async function uploadFiles(selected: File[]) {
    if (progress) return
    setError('')
    if (!selected.length) return
    if (selected.length + uploads > studioMaximumFiles) {
      setError('Choose up to eight clips or photos total.')
      return
    }
    const invalid = selected.find(
      (file) =>
        !studioContentType(file.name) ||
        !file.size ||
        file.size > studioMaximumBytes,
    )
    if (invalid) {
      setError(`${invalid.name} must be a supported clip or photo under 50 MB.`)
      return
    }
    let uploaded = 0
    try {
      for (const file of selected) {
        setProgress(`Uploading ${uploaded + 1} of ${selected.length}…`)
        const target = await send({
          action: 'upload',
          project,
          file: { name: file.name, bytes: file.size },
        })
        const response = await fetch(target.url, {
          method: target.method,
          headers: { 'Content-Type': target.contentType },
          body: file,
          credentials: 'omit',
        })
        if (!response.ok) throw new Error(`Could not upload ${file.name}.`)
        uploaded++
      }
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not upload the files.',
      )
    } finally {
      if (uploaded) router.refresh()
      setProgress('')
    }
  }

  return (
    <section
      aria-label="Media library"
      className="bg-card min-w-0 rounded-xl border p-3"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return
        event.preventDefault()
        void uploadFiles(Array.from(event.dataTransfer.files))
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Media library</h3>
        <input
          ref={picker}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose clips or photos"
          multiple
          disabled={!!progress || uploads >= studioMaximumFiles}
          onChange={upload}
          accept=".mp4,.mov,.webm,.jpg,.jpeg,.png,.webp"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => picker.current?.click()}
          disabled={!!progress || uploads >= studioMaximumFiles}
        >
          <Upload aria-hidden="true" /> Upload media
        </Button>
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        {uploads} of {studioMaximumFiles} uploads · 50 MB each
      </p>
      <details className="mt-3 rounded-lg border p-2">
        <summary className="cursor-pointer text-sm font-medium">
          Add job footage
        </summary>
        <div className="mt-2 grid gap-2">
          <label className="grid gap-1 text-xs">
            Service date
            <Input
              type="date"
              value={jobDate}
              onChange={(event) => setJobDate(event.target.value)}
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={adding || !jobDate || serviceDates.includes(jobDate)}
            onClick={attachJobFootage}
          >
            <CalendarDays aria-hidden="true" />
            {adding
              ? 'Adding…'
              : serviceDates.includes(jobDate)
                ? 'Day added'
                : 'Add cleared media'}
          </Button>
          {serviceDates.length > 0 && (
            <p className="text-muted-foreground text-xs">
              Added dates {serviceDates.join(', ')}
            </p>
          )}
        </div>
      </details>
      {files.length > 0 ? (
        <ul className="mt-3 grid max-h-56 gap-1.5 overflow-y-auto">
          {files.map(({ file, name, kind, serviceDate }) => {
            const Icon = kind === 'video' ? FileVideo : ImageIcon
            return (
              <li key={file}>
                <button
                  type="button"
                  onClick={() => selectFile(file)}
                  aria-pressed={activeFile === file}
                  className="hover:bg-muted flex w-full min-w-0 items-center gap-2 rounded-md border border-transparent px-2 py-2 text-left text-sm aria-pressed:border-emerald-500/45 aria-pressed:bg-emerald-600/15"
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  <span className="min-w-0" title={name}>
                    <span className="block truncate">{name}</span>
                    {serviceDate && (
                      <span className="text-muted-foreground block text-xs">
                        {serviceDate} job
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground mt-4 rounded-lg border border-dashed p-4 text-center text-sm">
          Drop clips or photos here.
        </p>
      )}
      {preview}
      {progress && (
        <p role="status" className="text-muted-foreground mt-2 text-sm">
          {progress}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive mt-2 text-sm">
          {error}
        </p>
      )}
    </section>
  )
}

export function StudioTrashAction({
  project,
  title,
  restore = false,
}: {
  project: string
  title: string
  restore?: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const action = restore ? 'Restore' : 'Delete'

  async function change() {
    if (
      !restore &&
      !window.confirm(
        `Move “${title}” to Trash? You can restore it from Content Studio. Publishing Queue entries stay in place.`,
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      await send({ action: restore ? 'restore' : 'trash', project })
      router.refresh()
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not move this project.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="shrink-0">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        aria-label={`${action} ${title}`}
        onClick={change}
      >
        {busy ? 'Saving…' : action}
      </Button>
      {error && (
        <p role="alert" className="text-destructive max-w-32 text-xs">
          {error}
        </p>
      )}
    </div>
  )
}
