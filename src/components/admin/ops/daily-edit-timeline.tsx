'use client'

import {
  Blend,
  Film,
  Frame,
  Image,
  Mic2,
  Music2,
  Scissors,
  Type,
} from 'lucide-react'
import { useRef } from 'react'
import { EDIT_FPS } from '@/lib/daily-edit/framing'
import type { TrimMode } from '@/lib/daily-edit/shot-timeline'
import type { ReviewShot } from '@/lib/daily-edit/shared'

export type TimelineShot = ReviewShot & { id: number }
export type TimelineItem = {
  id: string
  label: string
  display?: string
  transition?: 'cut' | 'dissolve'
  start: number
  end?: number
  row?: number
  onSelect: () => void
}
type Track =
  | 'framing'
  | 'transitions'
  | 'text'
  | 'cutaway'
  | 'music'
  | 'voiceover'
export type TimelineTracks = Record<Track, TimelineItem[]>

const trackLabels = [
  {
    key: 'framing',
    label: 'Framing',
    Icon: Frame,
    rows: 1,
    color: 'bg-[#614a37]',
  },
  {
    key: 'transitions',
    label: 'Transitions',
    Icon: Scissors,
    rows: 1,
    color: 'bg-[#604767]',
  },
  { key: 'text', label: 'Text', Icon: Type, rows: 3, color: 'bg-[#344e6f]' },
  {
    key: 'cutaway',
    label: 'Cutaway',
    Icon: Image,
    rows: 1,
    color: 'bg-[#4d476b]',
  },
  {
    key: 'voiceover',
    label: 'Voiceover',
    Icon: Mic2,
    rows: 1,
    color: 'bg-[#6b4735]',
  },
  {
    key: 'music',
    label: 'Music',
    Icon: Music2,
    rows: 1,
    color: 'bg-[#3b5543]',
  },
] as const
const trackRowHeight = 40

export function formatEditTime(seconds: number) {
  const rounded = Math.floor(seconds)
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
}

export function DailyEditTimeline({
  shots,
  selectedId,
  duration,
  extent,
  playhead,
  tracks,
  selectedItem,
  trimMode,
  setTrimMode,
  editAt,
  thumbnails,
  busy,
  selectShot,
  moveShot,
  trimShot,
  seek,
}: {
  shots: TimelineShot[]
  selectedId: number
  duration: number
  extent: number
  playhead: number | null
  tracks?: TimelineTracks
  selectedItem?: string | null
  trimMode: TrimMode
  setTrimMode?: (mode: TrimMode) => void
  editAt?: number
  thumbnails?: { url: string; count: number }
  busy: boolean
  selectShot: (id: number, inspect?: boolean) => void
  moveShot: (id: number, target: number) => void
  trimShot: (
    id: number,
    edge: 'start' | 'end',
    seconds: number,
    clamp?: boolean,
  ) => boolean
  seek: (time: number) => void
}) {
  const dragClip = useRef<number | null>(null)
  const shotTrack = useRef<HTMLDivElement>(null)
  const trim = useRef<{
    pointer: number
    x: number
    seconds: number
    scale: number
  } | null>(null)
  const durationStep =
    [2, 3, 5, 10].find((seconds) => extent / seconds <= 7) ?? 10
  const ticks = Array.from(
    { length: Math.ceil(extent / durationStep) },
    (_, index) => index * durationStep,
  )
  const percent = (seconds: number) => `${(seconds / extent) * 100}%`
  const visibleTracks = tracks ? trackLabels : []
  const labelRows = visibleTracks
    .map(({ rows }) => `${rows * trackRowHeight}px`)
    .join(' ')

  return (
    <section
      aria-label="Edit timeline"
      className="min-w-0 rounded-xl border border-[#344744] bg-[#101b1a] p-3 text-[#eaf4ee] sm:p-4"
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">Timeline</h4>
        <span className="text-xs text-[#a8b9b4] tabular-nums">
          {shots.length} {shots.length === 1 ? 'shot' : 'shots'} ·{' '}
          {duration.toFixed(1)}s
        </span>
      </div>
      {setTrimMode && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="flex items-center gap-2 text-xs text-[#b6c8c2]">
            Trim mode
            <select
              className="h-8 rounded border border-[#49605b] bg-[#182624] px-2 text-[#eaf4ee]"
              value={trimMode}
              disabled={busy}
              onChange={(event) => setTrimMode(event.target.value as TrimMode)}
            >
              <option value="ripple">Ripple trim</option>
              <option value="roll">Roll cut</option>
            </select>
          </label>
          <p className="text-[11px] text-[#b6c8c2]">
            {trimMode === 'ripple'
              ? 'Moves later shots and their timing.'
              : 'Moves the join and keeps the total length.'}
          </p>
        </div>
      )}
      <div className="overflow-x-auto pb-1">
        <div className="grid min-w-[30rem] grid-cols-[4.75rem_minmax(0,1fr)] gap-2">
          <div
            className="sticky left-0 z-30 grid gap-1 bg-[#101b1a] text-xs"
            style={{ gridTemplateRows: `1.75rem 3.75rem ${labelRows}` }}
          >
            <div />
            {[{ label: 'Shots', Icon: Film }, ...visibleTracks].map(
              ({ label, Icon }) => (
                <div
                  key={label}
                  className="flex items-center gap-1 text-[#b6c8c2]"
                >
                  <Icon className="size-3 shrink-0" aria-hidden="true" />
                  {label}
                </div>
              ),
            )}
          </div>
          <div className="relative grid gap-1">
            <div className="relative h-7 rounded-sm border-b border-[#344744] text-[11px] text-[#b6c8c2] tabular-nums focus-within:ring-1 focus-within:ring-[#adf4ca]">
              {ticks.map((seconds) => (
                <span
                  key={seconds}
                  aria-hidden="true"
                  className="absolute bottom-0 border-l border-[#49605b] px-1 pb-1"
                  style={{ left: percent(seconds) }}
                >
                  {formatEditTime(seconds)}
                </span>
              ))}
              <input
                type="range"
                aria-label="Timeline playhead"
                min={0}
                max={Math.round(extent * EDIT_FPS)}
                step={1}
                value={Math.round((playhead ?? 0) * EDIT_FPS)}
                aria-valuetext={`${(playhead ?? 0).toFixed(2)} seconds`}
                disabled={!shots.length}
                className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
                onChange={(event) =>
                  seek(event.target.valueAsNumber / EDIT_FPS)
                }
              />
            </div>
            <div ref={shotTrack} className="flex h-[3.75rem]">
              {!shots.length && (
                <p className="grid flex-1 place-items-center rounded-md border border-dashed border-[#49605b] px-2 text-xs text-[#b6c8c2]">
                  Add media to the timeline
                </p>
              )}
              {shots.map(({ id, clip, start, end }, index) => (
                <div
                  key={id}
                  style={{ width: percent(end - start) }}
                  className="relative min-w-0 shrink-0"
                >
                  <button
                    type="button"
                    draggable={!busy && shots.length > 1}
                    disabled={busy}
                    aria-label={`Select shot ${index + 1}`}
                    aria-pressed={selectedId === id}
                    title={`Shot ${index + 1} · ${(end - start).toFixed(2)}s`}
                    className="relative flex size-full min-w-0 flex-col justify-end overflow-hidden rounded-md border border-[#48665c] bg-[#26433a] px-1 pb-1 text-left text-xs hover:bg-[#34574a] aria-pressed:border-[#adf4ca] aria-pressed:bg-[#bce9cf] aria-pressed:text-[#152f24]"
                    onClick={() => selectShot(id)}
                    onDragStart={(event) => {
                      dragClip.current = id
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', String(id))
                    }}
                    onDragOver={(event) => {
                      if (dragClip.current !== null && dragClip.current !== id)
                        event.preventDefault()
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      if (dragClip.current !== null)
                        moveShot(dragClip.current, index)
                      dragClip.current = null
                    }}
                    onDragEnd={() => {
                      dragClip.current = null
                    }}
                  >
                    {thumbnails && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-6 opacity-80"
                        style={{
                          backgroundImage: `url("${thumbnails.url}")`,
                          backgroundSize: `${thumbnails.count * 100}% 100%`,
                          backgroundPosition: `${((clip - 1) * 100) / Math.max(1, thumbnails.count - 1)}% 0`,
                        }}
                      />
                    )}
                    <span className="block w-full truncate font-semibold">
                      Shot {index + 1}
                    </span>
                    <span className="block w-full truncate tabular-nums opacity-90">
                      {(end - start).toFixed(1)}s
                    </span>
                  </button>
                  {selectedId === id &&
                    (['start', 'end'] as const).map((edge) => (
                      <button
                        key={edge}
                        type="button"
                        disabled={
                          busy ||
                          (trimMode === 'roll' &&
                            (edge === 'start'
                              ? index === 0
                              : index === shots.length - 1))
                        }
                        aria-label={
                          edge === 'start'
                            ? 'Drag shot start to trim'
                            : 'Drag shot end to trim'
                        }
                        title={edge === 'start' ? 'Trim start' : 'Trim end'}
                        className={`absolute inset-y-0 z-20 w-3.5 cursor-ew-resize touch-none rounded border border-[#a8deb9] bg-[#356b52]/90 text-white focus-visible:outline-2 focus-visible:outline-white ${edge === 'start' ? 'left-0' : 'right-0'}`}
                        onPointerDown={(event) => {
                          const width =
                            shotTrack.current?.getBoundingClientRect().width
                          if (event.button !== 0 || !width) return
                          event.preventDefault()
                          event.currentTarget.focus()
                          event.currentTarget.setPointerCapture(event.pointerId)
                          trim.current = {
                            pointer: event.pointerId,
                            x: event.clientX,
                            seconds: edge === 'start' ? start : end,
                            scale: extent / width,
                          }
                        }}
                        onPointerMove={(event) => {
                          const current = trim.current
                          if (current?.pointer !== event.pointerId) return
                          const delta =
                            (event.clientX - current.x) * current.scale
                          trimShot(
                            id,
                            edge,
                            current.seconds +
                              Math.round(delta * EDIT_FPS) / EDIT_FPS,
                            true,
                          )
                        }}
                        onLostPointerCapture={() => {
                          trim.current = null
                        }}
                        onKeyDown={(event) => {
                          if (
                            event.key !== 'ArrowLeft' &&
                            event.key !== 'ArrowRight'
                          )
                            return
                          event.preventDefault()
                          const direction = event.key === 'ArrowLeft' ? -1 : 1
                          trimShot(
                            id,
                            edge,
                            (edge === 'start' ? start : end) +
                              (direction * (event.shiftKey ? 6 : 1)) / EDIT_FPS,
                            true,
                          )
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="block font-mono text-[10px]"
                        >
                          ‖
                        </span>
                      </button>
                    ))}
                </div>
              ))}
              {shots.length > 0 && extent > duration + 0.01 && (
                <div
                  aria-hidden="true"
                  style={{ width: percent(extent - duration) }}
                />
              )}
            </div>
            {tracks &&
              visibleTracks.map(({ key, label, rows, color }) => (
                <div
                  key={key}
                  aria-label={label}
                  role="group"
                  className="relative rounded-md bg-[#182624]"
                  style={{ height: rows * trackRowHeight }}
                >
                  {tracks[key].map(
                    ({
                      id,
                      label: name,
                      display,
                      transition,
                      start,
                      end,
                      row = 0,
                      onSelect,
                    }) => (
                      <button
                        key={id}
                        type="button"
                        disabled={busy}
                        aria-label={name}
                        aria-pressed={selectedItem === id}
                        title={name}
                        onClick={onSelect}
                        className={`absolute z-10 h-8 min-w-5 truncate rounded border border-white/20 px-1.5 text-left text-[11px] font-medium hover:brightness-125 focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-white aria-pressed:z-20 aria-pressed:border-[#adf4ca] aria-pressed:bg-[#bce9cf] aria-pressed:text-[#152f24] ${color} ${end === undefined ? 'grid w-6 -translate-x-1/2 place-items-center p-0' : ''} ${transition === 'dissolve' ? 'border-[#e0b5e6]' : ''}`}
                        style={{
                          top: row * trackRowHeight + 4,
                          left: percent(start),
                          width:
                            end === undefined
                              ? undefined
                              : percent(end - start),
                        }}
                      >
                        {transition === 'dissolve' ? (
                          <Blend className="size-3.5" aria-hidden="true" />
                        ) : transition === 'cut' ? (
                          <Scissors className="size-3.5" aria-hidden="true" />
                        ) : (
                          (display ?? name)
                        )}
                      </button>
                    ),
                  )}
                </div>
              ))}
            {editAt !== undefined && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-7 z-10 border-l border-dashed border-[#f5aa70]"
                style={{ left: percent(Math.min(editAt, duration)) }}
              />
            )}
            {playhead !== null && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-1 z-10 w-px bg-[#f1ce9c]/85"
                style={{ left: percent(Math.min(playhead, duration)) }}
              >
                <div className="size-2 -translate-x-1/2 rotate-45 rounded-sm bg-[#f1ce9c]" />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
