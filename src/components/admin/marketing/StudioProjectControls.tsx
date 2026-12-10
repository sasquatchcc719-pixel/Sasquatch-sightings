'use client'

import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { FileVideo, ImageIcon, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  studioContentType,
  studioMaximumBytes,
  studioMaximumFiles,
  studioUrl,
} from '@/lib/daily-edit/studio-shared'

const endpoint = '/api/admin/marketing/content-studio'

async function send(body: object) {
  const response = await fetch(endpoint, {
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
      const title = new FormData(event.currentTarget).get('title')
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
        Project name
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="studio-project-title"
          name="title"
          placeholder="e.g. How we clean an area rug"
          className="min-w-44 flex-1"
          required
          maxLength={100}
        />
        <Button type="submit" disabled={busy}>
          {busy ? 'Creating…' : 'Create project'}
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
}: {
  project: string
  files: { file: string; name: string; kind: 'video' | 'photo' }[]
}) {
  const router = useRouter()
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const selected = new FormData(form)
      .getAll('files')
      .filter((entry): entry is File => entry instanceof File && !!entry.name)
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
      form.reset()
      setProgress('')
    }
  }

  return (
    <Card className="gap-4 p-4 md:p-5">
      <div>
        <h2 className="font-semibold">Source clips and photos</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Add media you have permission to use. Up to eight files, 50 MB each.
          MP4, MOV, WebM, JPEG, PNG or WebP.
        </p>
      </div>
      {files.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2">
          {files.map(({ file, name, kind }) => {
            const Icon = kind === 'video' ? FileVideo : ImageIcon
            return (
              <li
                key={file}
                className="bg-muted/50 flex items-center gap-2 rounded-md px-3 py-2 text-sm"
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="truncate" title={name}>
                  {name}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {files.length < studioMaximumFiles && (
        <form onSubmit={upload} className="flex flex-wrap items-center gap-2">
          <Input
            className="max-w-md"
            type="file"
            name="files"
            aria-label="Choose clips or photos"
            multiple
            required
            disabled={!!progress}
            accept=".mp4,.mov,.webm,.jpg,.jpeg,.png,.webp"
          />
          <Button type="submit" variant="outline" disabled={!!progress}>
            <Upload aria-hidden="true" /> Upload files
          </Button>
        </form>
      )}
      {progress && (
        <p role="status" className="text-muted-foreground text-sm">
          {progress}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </Card>
  )
}
