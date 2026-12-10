'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DAILY_EDIT_MUSIC_URL } from '@/lib/daily-edit/shared'
import type { MusicPreview } from '@/lib/daily-edit/music-previews'

const monthName = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  timeZone: 'UTC',
})

export function MusicPreviewList({ tracks }: { tracks: MusicPreview[] }) {
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const entries = list.current
    return () => {
      entries?.querySelectorAll('audio').forEach((audio) => {
        if (!audio.paused) audio.pause()
      })
    }
  }, [])

  return (
    <ol className="grid gap-2" ref={list}>
      {tracks.map(
        ({ id, title, artist, description, durationSeconds, months }) => (
          <li key={id} className="bg-muted/30 min-w-0 rounded-md border p-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-medium">{title}</h3>
              {durationSeconds && (
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {Math.floor(durationSeconds / 60)}:
                  {String(Math.floor(durationSeconds % 60)).padStart(2, '0')}
                </span>
              )}
            </div>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {[artist, description].filter(Boolean).join(' · ')}
            </p>
            {months && (
              <p className="text-muted-foreground mt-0.5 text-xs">
                {months
                  .map((month) =>
                    monthName.format(new Date(Date.UTC(2020, month - 1, 1))),
                  )
                  .join(', ')}{' '}
                only
              </p>
            )}
            <audio
              controls
              controlsList="nodownload"
              preload="none"
              className="mt-2 h-9 w-full"
              src={`${DAILY_EDIT_MUSIC_URL}/${encodeURIComponent(id)}?trim=1`}
              aria-label={`Play ${title}`}
              onPlay={(event) => {
                const playing = event.currentTarget
                list.current?.querySelectorAll('audio').forEach((audio) => {
                  if (audio !== playing && !audio.paused) audio.pause()
                })
              }}
            />
          </li>
        ),
      )}
    </ol>
  )
}

function useMusicPreviews(endpoint: string, enabled: boolean) {
  const [tracks, setTracks] = useState<MusicPreview[]>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!enabled || tracks) return
    const cancel = new AbortController()
    async function load() {
      try {
        const response = await fetch(`${endpoint}&music-library=1`, {
          signal: cancel.signal,
        })
        if (!response.ok) throw new Error('Music library unavailable')
        const result = await response.json()
        if (!cancel.signal.aborted) {
          setFailed(false)
          setTracks(result.tracks)
        }
      } catch {
        if (!cancel.signal.aborted) setFailed(true)
      }
    }
    void load()
    return () => cancel.abort()
  }, [endpoint, enabled, tracks])

  return { tracks, failed }
}

function MusicPreviewContent({
  tracks,
  failed,
}: {
  tracks: MusicPreview[] | undefined
  failed: boolean
}) {
  return tracks?.length ? (
    <MusicPreviewList tracks={tracks} />
  ) : (
    <p
      role={failed ? 'alert' : 'status'}
      className="text-muted-foreground p-2 text-sm"
    >
      {failed
        ? 'Could not load the music library. Reopen it to try again.'
        : tracks
          ? 'No tracks are available.'
          : 'Loading tracks…'}
    </p>
  )
}

export function StudioMusicPreviews({ endpoint }: { endpoint: string }) {
  const { tracks, failed } = useMusicPreviews(endpoint, true)
  return <MusicPreviewContent tracks={tracks} failed={failed} />
}

export function MusicLibraryDropdown({ endpoint }: { endpoint: string }) {
  const control = useRef<HTMLButtonElement>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const { tracks, failed } = useMusicPreviews(endpoint, open)

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !wrapper.current?.contains(event.target)
      )
        setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      control.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className="relative shrink-0" ref={wrapper}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        ref={control}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen(!open)
        }}
      >
        Music library{' '}
        <ChevronDown
          className={open ? 'rotate-180' : undefined}
          aria-hidden="true"
        />
      </Button>
      {open && (
        <section
          id={panelId}
          aria-label="Music previews"
          className="bg-popover text-popover-foreground absolute top-full right-0 z-40 mt-2 max-h-[min(26rem,55vh)] w-[min(22rem,calc(100vw-5rem))] overflow-y-auto overscroll-contain rounded-lg border p-2.5 shadow-lg"
        >
          <MusicPreviewContent tracks={tracks} failed={failed} />
        </section>
      )}
    </div>
  )
}
