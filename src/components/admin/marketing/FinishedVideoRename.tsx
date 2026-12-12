'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  finishedVideoTitleMaxLength,
  publishingApi,
  type FinishedVideo,
} from '@/lib/publishing/shared'

export function FinishedVideoRename({
  video,
  onSaved,
}: {
  video: FinishedVideo
  onSaved?: (video: FinishedVideo) => void
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const rename = useMutation({
    mutationFn: async (title: string) => {
      const response = await fetch(publishingApi, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rename-video', key: video.key, title }),
      })
      const result = await response.json()
      if (!response.ok)
        throw new Error(result.error || 'Could not save the video name.')
      return result.video as FinishedVideo
    },
    onSuccess: (saved) => {
      setEditing(false)
      if (onSaved) onSaved(saved)
      else router.refresh()
    },
  })

  if (!editing)
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Rename ${video.title}`}
        onClick={() => {
          rename.reset()
          setEditing(true)
        }}
      >
        Rename
      </Button>
    )

  return (
    <form
      className="w-full space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!rename.isPending) {
          const title = new FormData(event.currentTarget).get('title')
          rename.mutate(String(title ?? '').trim())
        }
      }}
    >
      <label className="block space-y-1 text-sm">
        <span>Video name</span>
        <input
          name="title"
          defaultValue={video.title}
          maxLength={finishedVideoTitleMaxLength}
          disabled={rename.isPending}
          required
          autoFocus
          className="border-input bg-background block w-full rounded-md border px-3 py-2 text-sm"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={rename.isPending}>
          {rename.isPending ? 'Saving…' : 'Save name'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={rename.isPending}
          onClick={() => setEditing(false)}
        >
          Cancel
        </Button>
      </div>
      {rename.error && (
        <p role="alert" className="text-destructive text-sm">
          {rename.error.message}
        </p>
      )}
    </form>
  )
}
