'use client'

import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Film, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  EditorToolStrip,
  editorSectionLabel,
  studioWorkspaceGrid,
  type EditorSection,
} from '@/components/admin/ops/daily-edit-tools'
import { StudioMusicPreviews } from '@/components/admin/ops/daily-edit-music-library'
import {
  DailyEditTimeline,
  type TimelineShot,
} from '@/components/admin/ops/daily-edit-timeline'
import { EDIT_FPS, shotTimeBounds } from '@/lib/daily-edit/framing'
import { DAILY_EDIT_URL, MAX_EDIT_DURATION } from '@/lib/daily-edit/shared'
import {
  studioMaximumFiles,
  studioMediaEndpoint,
  studioPhotoSeconds,
  type StudioFile,
  type StudioTimeline,
} from '@/lib/daily-edit/studio-shared'
import { StudioUploads } from './StudioProjectControls'

type Cut = TimelineShot & { file: string; sourceDuration: number }
const frame = 1 / EDIT_FPS
const firstClipSeconds = 6

export function StudioWorkspace({
  project,
  files,
  serviceDates,
  busy,
  render,
}: {
  project: string
  files: StudioFile[]
  serviceDates?: string[]
  busy: boolean
  render: (shots: StudioTimeline, section: EditorSection) => void
}) {
  const player = useRef<HTMLVideoElement>(null)
  const requestedTime = useRef(0)
  const nextId = useRef(1)
  const [selectedFile, setSelectedFile] = useState<string>()
  const [section, setSection] = useState<EditorSection>('shots')
  const [selectedId, setSelectedId] = useState(0)
  const [shots, setShots] = useState<Cut[]>([])
  const [lengths, setLengths] = useState<Record<string, number>>({})
  const [errorFile, setErrorFile] = useState<string>()
  const [sourceTime, setSourceTime] = useState(0)

  const active = files.find(({ file }) => file === selectedFile) ?? files[0]
  const selected = shots.find(({ id }) => id === selectedId)
  const selectedName = files.find(({ file }) => file === selected?.file)?.name
  const position = shots.findIndex(({ id }) => id === selectedId)
  const sourceDuration =
    active?.kind === 'photo' ? studioPhotoSeconds : lengths[active?.file ?? '']
  const bounds = shotTimeBounds(shots)
  const duration = (bounds.at(-1)?.end ?? 0) / EDIT_FPS
  const tailRoom = MAX_EDIT_DURATION - duration
  const canAdd =
    !busy &&
    !!active &&
    sourceDuration >= 0.5 &&
    tailRoom >= 0.5 &&
    shots.length < studioMaximumFiles
  const playhead =
    selected && active?.file === selected.file && bounds[position]
      ? bounds[position].start / EDIT_FPS +
        Math.min(
          selected.end - selected.start,
          Math.max(0, sourceTime - selected.start),
        )
      : null

  function show(file: string, time = 0) {
    requestedTime.current = time
    if (active?.file === file && player.current?.readyState)
      player.current.currentTime = time
    setSelectedFile(file)
    setSourceTime(time)
  }

  function openShot(id: number) {
    const shot = shots.find((item) => item.id === id)
    if (!shot) return
    setSelectedId(id)
    setSection('shots')
    show(shot.file, shot.start)
  }

  function addShot() {
    if (!canAdd || !active) return
    const id = nextId.current++
    setShots((previous) => [
      ...previous,
      {
        id,
        clip: id,
        file: active.file,
        sourceDuration,
        start: 0,
        end: Math.min(firstClipSeconds, sourceDuration, tailRoom),
      },
    ])
    setSelectedId(id)
    setSection('shots')
    show(active.file)
  }

  function moveShot(id: number, target: number) {
    setShots((current) => {
      const index = current.findIndex((shot) => shot.id === id)
      if (
        index < 0 ||
        index === target ||
        target < 0 ||
        target >= current.length
      )
        return current
      const next = [...current]
      const [shot] = next.splice(index, 1)
      next.splice(target, 0, shot)
      return next
    })
  }

  function trimShot(id: number, edge: 'start' | 'end', seconds: number) {
    setShots((current) =>
      current.map((shot) => {
        if (shot.id !== id) return shot
        const time = Math.round(seconds * EDIT_FPS) * frame
        return edge === 'start'
          ? { ...shot, start: Math.min(shot.end - 0.5, Math.max(0, time)) }
          : {
              ...shot,
              end: Math.max(
                shot.start + 0.5,
                Math.min(shot.sourceDuration, time),
              ),
            }
      }),
    )
    return true
  }

  function seek(time: number) {
    const index = bounds.findIndex(({ end }) => time * EDIT_FPS < end)
    const target = index < 0 ? shots.length - 1 : index
    const shot = shots[target]
    if (!shot) return
    setSelectedId(shot.id)
    show(
      shot.file,
      Math.min(
        shot.end,
        shot.start + Math.max(0, time - bounds[target].start / EDIT_FPS),
      ),
    )
  }

  function removeShot() {
    setShots((current) => current.filter(({ id }) => id !== selectedId))
    setSelectedId(0)
  }

  const sourceUrl = active
    ? `${studioMediaEndpoint}?${new URLSearchParams({ project, file: active.file })}`
    : ''
  return (
    <div className="grid gap-4">
      <EditorToolStrip active={section} onSelect={setSection} />
      <div className={studioWorkspaceGrid}>
        <StudioUploads
          project={project}
          files={files}
          serviceDates={serviceDates}
          activeFile={active?.file}
          selectFile={(file) => {
            setSelectedId(0)
            show(file)
          }}
        />
        <section
          aria-label="Source preview"
          className="bg-card min-w-0 rounded-xl border p-2.5 sm:p-3"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Preview</h3>
            {active && (
              <Button
                size="sm"
                variant="outline"
                type="button"
                disabled={!canAdd}
                onClick={addShot}
              >
                <Plus aria-hidden="true" /> Add to timeline
              </Button>
            )}
          </div>
          <div className="flex aspect-video max-h-[24rem] w-full items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-[#0b1115]">
            {active?.kind === 'video' ? (
              <video
                key={active.file}
                ref={player}
                className="size-full object-contain"
                src={sourceUrl}
                aria-label={active.name}
                playsInline
                controls
                muted
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget
                  if (!Number.isFinite(video.duration)) return
                  const length =
                    Math.floor(video.duration * EDIT_FPS) / EDIT_FPS
                  setLengths((current) => ({
                    ...current,
                    [active.file]: length,
                  }))
                  video.currentTime = Math.min(length, requestedTime.current)
                }}
                onTimeUpdate={(event) =>
                  setSourceTime(event.currentTarget.currentTime)
                }
                onError={() => setErrorFile(active.file)}
              />
            ) : active ? (
              // eslint-disable-next-line @next/next/no-img-element -- this is an authenticated source preview
              <img
                key={active.file}
                src={sourceUrl}
                alt={active.name}
                className="size-full object-contain"
                onError={() => setErrorFile(active.file)}
              />
            ) : (
              <div className="text-muted-foreground grid justify-items-center gap-2 p-4 text-center text-sm">
                <Film className="size-8" aria-hidden="true" />
                No clip selected
              </div>
            )}
          </div>
          {active && (
            <p
              className="text-muted-foreground mt-2 truncate text-xs"
              title={active.name}
            >
              {active.name}
            </p>
          )}
          {active && errorFile === active.file && (
            <p role="alert" className="text-muted-foreground mt-2 text-sm">
              This file could not be previewed. Try an MP4 or use the automatic
              draft option below.
            </p>
          )}
        </section>
        <section
          aria-label="Editing controls"
          className="bg-card min-w-0 rounded-xl border p-3 lg:col-span-full xl:col-span-1 xl:max-h-[28rem] xl:overflow-y-auto"
        >
          {section === 'shots' ? (
            <>
              <h3 className="font-semibold">Shot details</h3>
              {selected ? (
                <div className="mt-3 space-y-3">
                  <p className="truncate text-sm" title={selectedName}>
                    {selectedName}
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      aria-label="Move selected clip earlier"
                      disabled={busy || position < 1}
                      onClick={() => moveShot(selectedId, position - 1)}
                    >
                      <ArrowLeft aria-hidden="true" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      aria-label="Move selected clip later"
                      disabled={busy || position >= shots.length - 1}
                      onClick={() => moveShot(selectedId, position + 1)}
                    >
                      <ArrowRight aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={busy}
                      onClick={removeShot}
                    >
                      <Trash2 aria-hidden="true" /> Remove clip
                    </Button>
                    <span className="text-muted-foreground ml-1 text-xs tabular-nums">
                      {selected.start.toFixed(2)}–{selected.end.toFixed(2)} s
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground mt-2 text-sm">
                  Select a shot on the timeline to see its trim points and move
                  it in the cut.
                </p>
              )}
            </>
          ) : section === 'audio' ? (
            <>
              <h3 className="mb-2 font-semibold">Music previews</h3>
              <StudioMusicPreviews
                endpoint={`${DAILY_EDIT_URL}?project=${project}`}
              />
            </>
          ) : (
            <>
              <h3 className="font-semibold">{editorSectionLabel(section)}</h3>
              <p className="text-muted-foreground mt-2 text-sm">
                Render a preview to open these controls.
              </p>
            </>
          )}
        </section>
      </div>
      <DailyEditTimeline
        shots={shots}
        selectedId={selectedId}
        duration={duration}
        extent={Math.max(10, duration)}
        playhead={playhead}
        trimMode="ripple"
        busy={busy}
        selectShot={openShot}
        moveShot={moveShot}
        trimShot={trimShot}
        seek={seek}
      />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {shots.length > 0 &&
            (duration < 4 || duration > MAX_EDIT_DURATION) && (
              <p className="text-muted-foreground text-xs">
                Use 4–{MAX_EDIT_DURATION} seconds.
              </p>
            )}
          <Button
            type="button"
            disabled={busy || duration < 4 || duration > MAX_EDIT_DURATION}
            onClick={() =>
              render(
                shots.map(({ file, start, end }) => ({ file, start, end })),
                section,
              )
            }
          >
            Render preview
          </Button>
        </div>
      </div>
    </div>
  )
}
