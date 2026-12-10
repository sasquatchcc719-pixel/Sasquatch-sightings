'use client'

import { useRouter } from 'next/navigation'
import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { FileVideo, ImageIcon, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  studioContentType,
  studioMaximumBytes,
  studioMaximumFiles,
  studioUrl,
  type StudioFile,
} from '@/lib/daily-edit/studio-shared'

export const studioMediaEndpoint = '/api/admin/marketing/content-studio'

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
}: {
  project: string
  files: StudioFile[]
  activeFile?: string
  selectFile: (file: string) => void
  preview?: ReactNode
}) {
  const router = useRouter()
  const picker = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    void uploadFiles(Array.from(input.files ?? []))
    input.value = ''
  }

  async function uploadFiles(selected: File[]) {
    if (progress) return
    setError('')
    if (!selected.length) return
    if (selected.length + files.length > studioMaximumFiles) {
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
          disabled={!!progress || files.length >= studioMaximumFiles}
          onChange={upload}
          accept=".mp4,.mov,.webm,.jpg,.jpeg,.png,.webp"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => picker.current?.click()}
          disabled={!!progress || files.length >= studioMaximumFiles}
        >
          <Upload aria-hidden="true" /> Upload media
        </Button>
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        Clips and photos you have permission to use. {files.length} of{' '}
        {studioMaximumFiles} files · 50 MB each
      </p>
      {files.length > 0 ? (
        <ul className="mt-3 grid gap-1.5">
          {files.map(({ file, name, kind }) => {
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
                  <span className="truncate" title={name}>
                    {name}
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
