'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Download,
  Maximize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EDIT_FPS } from '@/lib/daily-edit/framing'
import { reviseShots } from '@/lib/daily-edit/shot-timeline'
import { DailyEditTimeline, formatEditTime } from './daily-edit-timeline'
import {
  DAILY_EDIT_URL,
  DAILY_EDIT_MUSIC_URL,
  clipEffectLabels,
  dailyEditLayoutLabels,
  MAX_FRAME_CHANGES,
  MAX_TIMED_TEXT,
  MAX_TIMED_TEXT_LENGTH,
  MAX_EDIT_HOOK_LENGTH,
  MAX_EDIT_TAKEAWAY_LENGTH,
  type ClipEffect,
  type DailyEditLayout,
  type DailyFramingInput,
  type DailyEditView,
  type EditCommand,
  type EditableShot,
  type TimedText,
} from '@/lib/daily-edit/shared'

const channels = {
  facebook: 'Facebook',
  youtube: 'YouTube Shorts',
  nextdoor: 'Nextdoor',
} as const
type Channel = keyof typeof channels

function FramingEditor({
  plan,
  revision,
  busy,
  mediaUrl,
  save,
  reportPending,
}: {
  plan: NonNullable<DailyEditView['plan']>
  revision: string
  busy: boolean
  mediaUrl: string
  save: (input: DailyFramingInput) => void
  reportPending: (revision: string | null) => void
}) {
  const player = useRef<HTMLVideoElement>(null)
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [playerError, setPlayerError] = useState(false)
  const [section, setSection] = useState<
    'shots' | 'framing' | 'text' | 'audio'
  >('shots')
  const [shots, setShots] = useState(plan.shots)
  const [selectedClip, setSelectedClip] = useState(1)
  const [trimError, setTrimError] = useState('')
  const [layout, setLayout] = useState(plan.layout)
  const [changes, setChanges] = useState(() =>
    plan.frames.map((frame, key) => ({
      ...frame,
      key,
      at: Number(frame.at.toFixed(3)),
    })),
  )
  const [removeMusic, setRemoveMusic] = useState(plan.musicMuted)
  const [musicStart, setMusicStart] = useState(plan.musicStart ?? 0)
  const [lastMusicStart, setLastMusicStart] = useState<number>()
  const soundtrack = useRef<HTMLAudioElement>(null)
  const stopAudition = useRef<number | null>(null)
  const [dissolves, setDissolves] = useState(
    () =>
      new Set((plan.dissolves ?? []).map((at) => Math.round(at * EDIT_FPS))),
  )
  const nextKey = useRef(plan.frames.length)
  const [storyText, setStoryText] = useState(() =>
    (plan.timedText ?? []).map((cue, key) => ({ ...cue, key })),
  )
  const nextTextKey = useRef(storyText.length)
  const [hook, setHook] = useState(plan.hook)
  const [takeaway, setTakeaway] = useState(plan.takeaway)
  const [effects, setEffects] = useState(plan.clipEffects ?? [])
  const selectedIndex = shots.findIndex(({ clip }) => clip === selectedClip)
  const selected = shots[selectedIndex]!
  const originalShot = plan.shots[selectedClip - 1]!
  const selectedEffect = effects.find(({ clip }) => clip === selectedClip)
  const shotsChanged = shots.some(({ clip, start, end }, index) => {
    const saved = plan.shots[index]
    return (
      !saved ||
      saved.clip !== clip ||
      saved.start !== start ||
      saved.end !== end
    )
  })
  const pending =
    shotsChanged ||
    layout !== plan.layout ||
    hook !== plan.hook ||
    takeaway !== plan.takeaway ||
    musicStart !== plan.musicStart ||
    removeMusic !== plan.musicMuted ||
    !plan.dissolves.every((at) => dissolves.has(Math.round(at * EDIT_FPS))) ||
    dissolves.size !== plan.dissolves.length ||
    JSON.stringify(
      changes.map(({ at, layout }) => [Math.round(at * EDIT_FPS), layout]),
    ) !==
      JSON.stringify(
        plan.frames.map(({ at, layout }) => [
          Math.round(at * EDIT_FPS),
          layout,
        ]),
      ) ||
    JSON.stringify(
      storyText.map(({ start, end, text }) => [start, end, text]),
    ) !==
      JSON.stringify(
        plan.timedText.map(({ start, end, text }) => [start, end, text]),
      ) ||
    JSON.stringify(
      effects
        .filter(({ zoom, shadows }) => zoom || shadows)
        .sort((a, b) => a.clip - b.clip),
    ) !== JSON.stringify([...plan.clipEffects].sort((a, b) => a.clip - b.clip))

  useEffect(() => {
    reportPending(pending ? revision : null)
  }, [pending, reportPending, revision])

  const duration = shots.reduce(
    (total, { start, end }) => total + end - start,
    0,
  )
  const visibleText = storyText.filter(({ text }) => text.trim())
  let timelineFrames: typeof plan.frames = changes
  let timelineText: TimedText[] = visibleText
  if (shotsChanged) {
    try {
      const preview = reviseShots(
        {
          decision: 'video',
          layout,
          frames: changes,
          timedText: visibleText,
          hook,
          takeaway,
          caption: plan.caption,
          track: plan.musicTrack,
          reason: '',
          shots: plan.shots.map(({ clip, start, end }) => ({
            asset: clip,
            start,
            end,
          })),
        },
        shots,
      )
      timelineFrames = preview.frames ?? []
      timelineText = preview.timedText ?? []
    } catch {
      timelineFrames = []
      timelineText = []
    }
  }
  const control = 'bg-background border-input h-9 rounded-md border px-2'
  const options = Object.entries(dailyEditLayoutLabels).map(
    ([value, label]) => (
      <option key={value} value={value}>
        {label}
      </option>
    ),
  )
  const clipCuts = new Map(
    plan.cuts.map((at, index) => [
      Math.round(at * EDIT_FPS),
      `Clip ${index + 1} → ${index + 2}`,
    ]),
  )
  const transitions = new Map(clipCuts)
  let previousLayout = layout
  for (const change of [...changes].sort((a, b) => a.at - b.at)) {
    const frame = Math.round(change.at * EDIT_FPS)
    if (
      frame <= 0 ||
      frame >= Math.round(plan.duration * EDIT_FPS) ||
      change.layout === previousLayout
    )
      continue
    const clip = transitions.get(frame)
    const frameLabel = dailyEditLayoutLabels[change.layout]
    transitions.set(frame, clip ? `${clip} · ${frameLabel}` : frameLabel)
    previousLayout = change.layout
  }

  function moveChange(oldAt: number, nextAt: number) {
    const previous = Math.round(oldAt * EDIT_FPS)
    if (!dissolves.has(previous) || clipCuts.has(previous)) return
    const next = new Set(dissolves)
    next.delete(previous)
    if (nextAt > 0) next.add(Math.round(nextAt * EDIT_FPS))
    setDissolves(next)
  }

  function addChange() {
    const current = getPlayhead()
    const proposed = [current, ...plan.cuts, plan.duration / 2].find(
      (at) =>
        at > 1 / 30 &&
        at < plan.duration - 1 / 30 &&
        !changes.some((change) => Math.abs(change.at - at) < 1 / 30),
    )
    const key = nextKey.current++
    const opening = layout === 'full' ? 'framed' : 'full'
    setChanges([
      ...changes,
      { key, at: Number((proposed ?? 0).toFixed(3)), layout: opening },
    ])
  }

  function addText() {
    const latestStart = plan.duration - 1
    const atPlayhead = Math.min(
      latestStart,
      Math.round(getPlayhead() * 100) / 100,
    )
    const start = [atPlayhead, 0, ...storyText.map(({ end }) => end)].find(
      (at) =>
        at >= 0 &&
        at <= latestStart &&
        storyText.every((cue) => at + 1 <= cue.start || at >= cue.end),
    )
    if (start === undefined) return
    const end = Math.min(
      start + 3,
      plan.duration,
      ...storyText.filter((cue) => cue.start > start).map((cue) => cue.start),
    )
    const key = nextTextKey.current++
    setStoryText([...storyText, { key, start, end, text: '' }])
  }

  function updateText(key: number, patch: Partial<TimedText>) {
    setStoryText((cues) =>
      cues.map((cue) => (cue.key === key ? { ...cue, ...patch } : cue)),
    )
  }

  function toggleEffect(
    clip: number,
    effect: 'zoom' | 'shadows',
    enabled: boolean,
  ) {
    setEffects((current) => {
      const existing: ClipEffect = current.find(
        (item) => item.clip === clip,
      ) ?? {
        clip,
        zoom: false,
        shadows: false,
      }
      return [
        ...current.filter((item) => item.clip !== clip),
        { ...existing, [effect]: enabled },
      ]
    })
  }

  function seek(at: number) {
    const video = player.current
    if (!video || !Number.isFinite(at)) return
    video.currentTime = at
    setPlayhead(at)
  }

  function getPlayhead() {
    return player.current?.currentTime ?? 0
  }

  function selectShot(clip: number) {
    const shot = shots.find((item) => item.clip === clip)
    const saved = plan.shots[clip - 1]
    if (!shot || !saved) return
    setSelectedClip(clip)
    setSection('shots')
    setTrimError('')
    seek((plan.cuts[clip - 2] ?? 0) + shot.start - saved.start)
  }

  function moveShot(clip: number, target: number) {
    setShots((current) => {
      const from = current.findIndex((shot) => shot.clip === clip)
      if (from < 0 || target === from || target < 0 || target >= current.length)
        return current
      const next = [...current]
      const [moved] = next.splice(from, 1)
      next.splice(target, 0, moved!)
      return next
    })
    setSelectedClip(clip)
    setSection('shots')
    setTrimError('')
  }

  function updateTrim(edge: 'start' | 'end', value: number) {
    if (value === selected[edge]) return true
    const updated = { ...selected, [edge]: value }
    if (
      !Number.isFinite(value) ||
      updated.start < originalShot.start ||
      updated.end > originalShot.end ||
      updated.end - updated.start < 0.5
    ) {
      setTrimError(
        'Use the current source range and leave at least half a second.',
      )
      return false
    }
    setTrimError('')
    setShots((current) =>
      current.map((shot) => (shot.clip === updated.clip ? updated : shot)),
    )
    seek(
      (plan.cuts[updated.clip - 2] ?? 0) +
        updated[edge] -
        originalShot.start -
        (edge === 'end' ? 1 / EDIT_FPS : 0),
    )
    return true
  }

  const sourcePlayhead =
    originalShot.start + playhead - (plan.cuts[selectedClip - 2] ?? 0)

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        save({
          revision,
          layout,
          ...(shotsChanged ? { shots } : {}),
          frames: changes.map(({ at, layout }) => ({ at, layout })),
          dissolves: [...dissolves]
            .filter((frame) => transitions.has(frame))
            .map((frame) => frame / EDIT_FPS),
          timedText: storyText.map(({ start, end, text }) => ({
            start,
            end,
            text,
          })),
          story: { hook, takeaway },
          clipEffects: effects.filter(({ zoom, shadows }) => zoom || shadows),
          removeMusic,
          ...(musicStart === (plan.musicStart ?? 0) ? {} : { musicStart }),
        })
      }}
      onInvalidCapture={(event) => {
        const target = event.target as HTMLElement
        const tab = target.closest<HTMLElement>('[data-edit-section]')?.dataset
          .editSection
        if (tab === 'framing' || tab === 'text' || tab === 'audio') {
          setSection(tab)
          window.requestAnimationFrame(() => target.focus())
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-foreground truncate text-lg font-semibold tracking-tight">
            {plan.hook}
          </p>
          <p className="text-muted-foreground text-xs">
            Private draft · {formatEditTime(plan.duration)} · Vertical video
          </p>
        </div>
        <Button
          type="submit"
          disabled={busy || duration < 4}
          className="bg-emerald-800 text-white hover:bg-emerald-900 dark:bg-emerald-300 dark:text-emerald-950 dark:hover:bg-emerald-200"
        >
          Render preview
        </Button>
      </div>
      <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(245px,0.44fr)]">
        <div className="grid min-w-0 gap-2">
          <div className="overflow-hidden rounded-xl border border-[#344744] bg-[#101b1a] text-[#eaf4ee]">
            <div className="flex items-center justify-between gap-2 border-b border-[#273936] px-3 py-2 text-xs">
              <h4 className="font-semibold">Video preview</h4>
              <span className="text-[#b6c8c2]">
                {pending ? 'Last render' : '9:16'}
              </span>
            </div>
            <div className="flex min-h-60 justify-center bg-[radial-gradient(ellipse_at_top,#263b34,#111b1a_74%)] p-3 sm:p-4">
              <video
                ref={player}
                className="aspect-[9/16] h-auto max-h-[43vh] w-44 max-w-full rounded-md bg-black object-contain shadow-xl ring-1 ring-white/10 sm:w-52"
                src={mediaUrl}
                poster={`${mediaUrl}&poster=1`}
                playsInline
                preload="metadata"
                aria-label="Private content draft"
                onTimeUpdate={(event) =>
                  setPlayhead(event.currentTarget.currentTime)
                }
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onError={() => setPlayerError(true)}
              />
            </div>
            <div className="flex min-w-0 items-center gap-2 border-t border-[#273936] px-2 py-1.5 sm:px-3">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                className="size-8 shrink-0 text-[#eaf4ee] hover:bg-white/10 hover:text-white"
                onClick={() => {
                  const video = player.current
                  if (!video) return
                  if (video.paused)
                    void video.play().catch(() => setPlayerError(true))
                  else video.pause()
                }}
              >
                {playing ? (
                  <Pause aria-hidden="true" />
                ) : (
                  <Play aria-hidden="true" />
                )}
              </Button>
              <span className="text-[11px] tabular-nums">
                {playhead.toFixed(2)}s
              </span>
              <input
                type="range"
                min={0}
                max={plan.duration}
                step={1 / EDIT_FPS}
                value={playhead}
                aria-label="Preview playhead"
                className="min-w-0 flex-1 accent-[#bce9cf]"
                onChange={(event) => seek(event.target.valueAsNumber)}
              />
              <span className="text-[11px] text-[#b6c8c2] tabular-nums">
                {plan.duration.toFixed(2)}s
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-[#eaf4ee] hover:bg-white/10 hover:text-white"
                aria-label={muted ? 'Unmute preview' : 'Mute preview'}
                onClick={() => {
                  if (player.current) player.current.muted = !muted
                  setMuted(!muted)
                }}
              >
                {muted ? (
                  <VolumeX aria-hidden="true" />
                ) : (
                  <Volume2 aria-hidden="true" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Full-screen preview"
                className="size-8 shrink-0 text-[#eaf4ee] hover:bg-white/10 hover:text-white"
                onClick={() => {
                  const video = player.current as
                    | (HTMLVideoElement & {
                        webkitEnterFullscreen?: () => void
                      })
                    | null
                  if (!video) return
                  if (video.requestFullscreen)
                    void video
                      .requestFullscreen()
                      .catch(() => video.webkitEnterFullscreen?.())
                  else video.webkitEnterFullscreen?.()
                }}
              >
                <Maximize aria-hidden="true" />
              </Button>
            </div>
            {playerError && (
              <p role="alert" className="px-3 pb-2 text-xs text-[#ffe1bd]">
                Preview could not play. Reload the page to try again.
              </p>
            )}
          </div>
          <DailyEditTimeline
            shots={shots}
            selectedClip={selectedClip}
            duration={duration}
            playhead={playhead}
            frames={timelineFrames}
            text={timelineText}
            music={
              removeMusic || !plan.musicTrack ? null : 'Approved soundtrack'
            }
            editingShots={shotsChanged}
            busy={busy}
            selectShot={selectShot}
            moveShot={moveShot}
            seek={seek}
          />
          {shotsChanged && (
            <p role="status" className="text-muted-foreground px-1 text-xs">
              {duration < 4
                ? 'Keep at least four seconds of footage to render.'
                : 'Shot changes are ready to render. The player still shows the previous cut.'}
            </p>
          )}
        </div>
        <div className="bg-card min-w-0 rounded-xl border">
          <div className="bg-muted/40 grid grid-cols-4 gap-1 rounded-t-xl border-b p-1.5 lg:grid-cols-2 xl:grid-cols-4">
            {(
              [
                ['shots', 'Shots'],
                ['framing', 'Frame'],
                ['text', 'Text'],
                ['audio', 'Audio'],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={section === key ? 'default' : 'ghost'}
                className="min-w-0 px-2"
                aria-controls={`daily-edit-section-${key}`}
                aria-pressed={section === key}
                onClick={() => setSection(key)}
              >
                {label}
              </Button>
            ))}
          </div>
          <section
            id="daily-edit-section-shots"
            hidden={section !== 'shots'}
            className="space-y-3 p-3 sm:p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">
                Shot {selectedIndex + 1}
              </h4>
              <span className="text-muted-foreground text-xs tabular-nums">
                {(selected.end - selected.start).toFixed(2)}s
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              Trim within the footage used in this draft. Drag a shot or use the
              buttons below to move it.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(['start', 'end'] as const).map((edge) => (
                <label
                  key={edge}
                  className="grid min-w-0 gap-1 text-xs font-medium"
                >
                  {edge === 'start' ? 'Source in' : 'Source out'}
                  <input
                    key={`${selectedClip}-${selected[edge]}`}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    defaultValue={selected[edge]}
                    className={`${control} w-full tabular-nums`}
                    disabled={busy}
                    onBlur={(event) => {
                      const input = event.currentTarget
                      if (!updateTrim(edge, input.valueAsNumber))
                        input.value = String(selected[edge])
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        event.currentTarget.blur()
                      }
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={
                  busy ||
                  sourcePlayhead <= selected.start ||
                  sourcePlayhead > selected.end - 0.5
                }
                onClick={() => updateTrim('start', sourcePlayhead)}
              >
                Set in at playhead
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={
                  busy ||
                  sourcePlayhead < selected.start + 0.5 ||
                  sourcePlayhead >= selected.end
                }
                onClick={() => updateTrim('end', sourcePlayhead)}
              >
                Set out at playhead
              </Button>
            </div>
            {trimError && (
              <p role="alert" className="text-destructive text-xs">
                {trimError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="Move shot earlier"
                disabled={busy || selectedIndex === 0}
                onClick={() => moveShot(selectedClip, selectedIndex - 1)}
              >
                <ArrowUp aria-hidden="true" /> Earlier
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="Move shot later"
                disabled={busy || selectedIndex === shots.length - 1}
                onClick={() => moveShot(selectedClip, selectedIndex + 1)}
              >
                <ArrowDown aria-hidden="true" /> Later
              </Button>
            </div>
            <fieldset
              className="flex flex-wrap gap-3 border-t pt-2"
              disabled={busy}
            >
              <legend className="pr-2 text-xs font-semibold">
                Shot effects
              </legend>
              {(['zoom', 'shadows'] as const).map((effect) => (
                <label
                  key={effect}
                  className="flex items-center gap-1.5 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selectedEffect?.[effect] ?? false}
                    onChange={(event) =>
                      toggleEffect(selectedClip, effect, event.target.checked)
                    }
                  />
                  {clipEffectLabels[effect]}
                </label>
              ))}
            </fieldset>
            {shotsChanged && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setShots(plan.shots)
                  setTrimError('')
                }}
              >
                Reset shot changes
              </Button>
            )}
          </section>
          <section
            id="daily-edit-section-framing"
            data-edit-section="framing"
            hidden={section !== 'framing'}
            className="space-y-3 p-3 sm:p-4"
          >
            <h4 className="text-sm font-semibold">Framing and transitions</h4>
            <label className="grid w-fit gap-1 text-sm">
              Opening frame
              <select
                className={control}
                value={layout}
                disabled={busy}
                onChange={(event) =>
                  setLayout(event.target.value as DailyEditLayout)
                }
              >
                {options}
              </select>
            </label>
            {changes.map((change, index) => (
              <div key={change.key} className="flex flex-wrap items-end gap-2">
                <label className="grid gap-1 text-sm">
                  Change {index + 1} at (seconds)
                  <input
                    className={`${control} w-28`}
                    type="number"
                    required
                    min="0.033"
                    max={plan.duration - 1 / 30}
                    step="any"
                    value={change.at || ''}
                    disabled={busy}
                    onChange={(event) => {
                      const at = Number(event.target.value)
                      moveChange(change.at, at)
                      setChanges(
                        changes.map((entry) =>
                          entry.key === change.key ? { ...entry, at } : entry,
                        ),
                      )
                    }}
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  Frame {index + 1}
                  <select
                    className={control}
                    value={change.layout}
                    aria-label={`Frame ${index + 1}`}
                    disabled={busy}
                    onChange={(event) => {
                      const next = event.target.value as DailyEditLayout
                      setChanges(
                        changes.map((entry) =>
                          entry.key === change.key
                            ? { ...entry, layout: next }
                            : entry,
                        ),
                      )
                    }}
                  >
                    {options}
                  </select>
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => seek(change.at)}
                >
                  Go to time
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove change ${index + 1}`}
                  onClick={() => {
                    moveChange(change.at, 0)
                    setChanges(
                      changes.filter((entry) => entry.key !== change.key),
                    )
                  }}
                >
                  Remove
                </Button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={addChange}
              disabled={busy || changes.length >= MAX_FRAME_CHANGES}
            >
              Add change at playhead
            </Button>
            {!!transitions.size && (
              <div className="grid gap-2 border-t pt-3">
                {[...transitions]
                  .sort(([a], [b]) => a - b)
                  .map(([frame, label]) => (
                    <div
                      key={frame}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <button
                        type="button"
                        className="min-w-12 rounded border px-1.5 py-1 text-xs underline hover:no-underline"
                        onClick={() =>
                          seek(Math.max(0, frame / EDIT_FPS - 0.35))
                        }
                      >
                        {(frame / EDIT_FPS).toFixed(2)}s
                      </button>
                      <label className="flex flex-wrap items-center gap-2 text-sm">
                        <span>{label}</span>
                        <select
                          className={control}
                          aria-label={`Transition at ${(frame / EDIT_FPS).toFixed(2)} seconds, ${label}`}
                          value={dissolves.has(frame) ? 'dissolve' : 'cut'}
                          disabled={busy}
                          onChange={(event) => {
                            const next = new Set(dissolves)
                            if (event.target.value === 'dissolve')
                              next.add(frame)
                            else next.delete(frame)
                            setDissolves(next)
                          }}
                        >
                          <option value="cut">Hard cut</option>
                          <option value="dissolve">Short dissolve</option>
                        </select>
                      </label>
                    </div>
                  ))}
              </div>
            )}
          </section>
          <section
            id="daily-edit-section-text"
            data-edit-section="text"
            hidden={section !== 'text'}
            className="p-3 sm:p-4"
          >
            <fieldset className="space-y-3" disabled={busy}>
              <legend className="pb-2 text-sm font-semibold">
                On-screen text
              </legend>
              <label className="grid gap-1 text-sm">
                Opening
                <input
                  type="text"
                  value={hook}
                  onChange={(event) => setHook(event.target.value)}
                  className={control}
                  maxLength={MAX_EDIT_HOOK_LENGTH}
                  required
                />
              </label>
              {storyText.map(({ key, start, end, text }, index) => (
                <div key={key} className="space-y-2 rounded-md border p-2">
                  <label className="grid gap-1 text-sm">
                    Line {index + 1}
                    <input
                      type="text"
                      value={text}
                      required
                      maxLength={MAX_TIMED_TEXT_LENGTH}
                      className={control}
                      onChange={(event) =>
                        updateText(key, { text: event.target.value })
                      }
                    />
                  </label>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="grid gap-1 text-sm">
                      Start (seconds)
                      <input
                        type="number"
                        value={start}
                        min={0}
                        max={plan.duration - 1}
                        step="any"
                        className={`${control} w-24`}
                        required
                        onChange={(event) =>
                          updateText(key, { start: Number(event.target.value) })
                        }
                      />
                    </label>
                    <label className="grid gap-1 text-sm">
                      End (seconds)
                      <input
                        type="number"
                        value={end}
                        min={start + 1}
                        max={plan.duration}
                        step="any"
                        className={`${control} w-24`}
                        required
                        onChange={(event) =>
                          updateText(key, { end: Number(event.target.value) })
                        }
                      />
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => seek(start)}
                    >
                      Go to time
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove text line ${index + 1}`}
                      onClick={() =>
                        setStoryText((cues) =>
                          cues.filter((cue) => cue.key !== key),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
              <label className="grid gap-1 text-sm">
                Closing
                <input
                  type="text"
                  value={takeaway}
                  onChange={(event) => setTakeaway(event.target.value)}
                  className={control}
                  maxLength={MAX_EDIT_TAKEAWAY_LENGTH}
                  required
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={addText}
                disabled={storyText.length === MAX_TIMED_TEXT}
              >
                Add text at playhead
              </Button>
            </fieldset>
          </section>
          <section
            id="daily-edit-section-audio"
            data-edit-section="audio"
            hidden={section !== 'audio'}
            className="space-y-3 p-3 sm:p-4"
          >
            <h5 className="text-sm font-semibold">Soundtrack clip</h5>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={removeMusic}
                onChange={(event) => setRemoveMusic(event.target.checked)}
              />
              Mute music
            </label>
            {!removeMusic && plan.musicTrack && (
              <>
                <audio
                  ref={soundtrack}
                  aria-label="Audition soundtrack"
                  src={`${DAILY_EDIT_MUSIC_URL}/${encodeURIComponent(plan.musicTrack)}?trim=1`}
                  className="w-full max-w-md"
                  controls
                  controlsList="nodownload"
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    const duration = event.currentTarget.duration
                    if (Number.isFinite(duration)) {
                      setLastMusicStart(
                        Math.max(
                          0,
                          Math.floor((duration - plan.duration) * 100) / 100,
                        ),
                      )
                    }
                  }}
                  onTimeUpdate={(event) => {
                    if (
                      stopAudition.current !== null &&
                      event.currentTarget.currentTime >= stopAudition.current
                    )
                      event.currentTarget.pause()
                  }}
                  onPause={() => {
                    stopAudition.current = null
                  }}
                />
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid gap-1 text-sm">
                    Music start (seconds)
                    <input
                      type="number"
                      className={`${control} w-28`}
                      min={0}
                      max={lastMusicStart}
                      step="any"
                      required
                      value={musicStart}
                      disabled={busy}
                      onChange={(event) =>
                        setMusicStart(Number(event.target.value))
                      }
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || lastMusicStart === undefined}
                    onClick={() => {
                      const audio = soundtrack.current
                      if (audio && lastMusicStart !== undefined)
                        setMusicStart(
                          Math.min(
                            lastMusicStart,
                            Math.round(audio.currentTime * 100) / 100,
                          ),
                        )
                    }}
                  >
                    Use audio playhead
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      busy ||
                      lastMusicStart === undefined ||
                      musicStart > lastMusicStart
                    }
                    onClick={() => {
                      const audio = soundtrack.current
                      if (!audio) return
                      audio.currentTime = musicStart
                      stopAudition.current = musicStart + plan.duration
                      void audio.play().catch(() => {
                        stopAudition.current = null
                      })
                    }}
                  >
                    Play selection
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">
                  Uses the next {Number(plan.duration.toFixed(2))} seconds of
                  the song.
                </p>
              </>
            )}
          </section>
        </div>
      </div>
    </form>
  )
}

export function DailyEditPanel({
  date,
  eligible,
  canApprove,
}: {
  date: string
  eligible: number
  canApprove: boolean
}) {
  const endpoint = `${DAILY_EDIT_URL}?date=${date}`
  const [draft, setDraft] = useState<DailyEditView | null>()
  const [fault, setFault] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [pendingRevision, setPendingRevision] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [channel, setChannel] = useState<Channel>('facebook')
  const working =
    !!draft &&
    (draft.status === 'queued' ||
      (draft.status === 'processing' && !draft.retryable))

  useEffect(() => {
    const cancel = new AbortController()
    async function read() {
      try {
        const response = await fetch(endpoint, {
          signal: cancel.signal,
          cache: 'no-store',
        })
        const result = await response.json()
        if (!response.ok) throw new Error(result.error)
        if (!cancel.signal.aborted) setDraft(result.draft)
      } catch (error) {
        if (!cancel.signal.aborted) {
          setFault(
            error instanceof Error
              ? error.message
              : 'Could not load the draft.',
          )
          setDraft(null)
        }
      }
    }
    void read()
    const timer = working ? window.setInterval(read, 4500) : undefined
    return () => {
      cancel.abort()
      window.clearInterval(timer)
    }
  }, [endpoint, working])

  async function send(command: EditCommand) {
    setFault('')
    setBusy(true)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      const latest = await fetch(endpoint, { cache: 'no-store' })
      const data = await latest.json()
      if (!latest.ok) throw new Error(data.error)
      setDraft(data.draft)
      setNote('')
      setReviewed(false)
      setCopied(false)
    } catch (error) {
      setFault(
        error instanceof Error ? error.message : 'Could not update the draft.',
      )
    } finally {
      setBusy(false)
    }
  }

  const mediaUrl = draft ? `${endpoint}&media=${draft.revision}` : ''
  const posts = draft?.posts ?? {}
  function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) return
    const form = new FormData(event.currentTarget)
    void send({
      action: 'record-post',
      revision: draft.revision,
      channel,
      url: String(form.get('url')),
      inquiries: Number(form.get('inquiries')),
      booked: Number(form.get('booked')),
      referrals: Number(form.get('referrals')),
    })
  }

  return (
    <Card
      className="border-emerald-700/25 p-4 md:p-5"
      role="region"
      aria-labelledby="daily-edit-title"
    >
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-emerald-600/15 p-2 text-emerald-600 dark:text-emerald-300">
          <Clapperboard className="size-5" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <h2 id="daily-edit-title" className="font-semibold">
            Daily Edit
          </h2>
          <p className="text-muted-foreground text-sm">
            {eligible} {eligible === 1 ? 'capture' : 'captures'} cleared for
            editing
          </p>
        </div>
        <Button asChild size="sm" variant="outline">
          <Link href={`/admin/operations/invoices/capture/music?date=${date}`}>
            Music library
          </Link>
        </Button>
      </div>

      {working && (
        <p role="status" className="text-muted-foreground text-sm">
          {draft?.status === 'queued'
            ? 'Waiting for the editing worker.'
            : 'Preparing the private draft.'}
        </p>
      )}
      {draft?.retryable && (
        <p role="status" className="text-muted-foreground text-sm">
          The render was interrupted. You can request it again.
        </p>
      )}
      {draft?.message && (
        <p className="text-muted-foreground text-sm">{draft.message}</p>
      )}
      {fault && (
        <p role="alert" className="text-destructive text-sm">
          {fault}
        </p>
      )}

      {draft?.plan && (
        <div className="space-y-4" key={draft.revision}>
          {draft.status === 'review' && draft.plan.decision === 'video' ? (
            <FramingEditor
              plan={draft.plan}
              revision={draft.revision}
              busy={busy}
              mediaUrl={mediaUrl}
              save={(input) => void send({ action: 'rerender', ...input })}
              reportPending={setPendingRevision}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-[minmax(160px,225px)_1fr]">
              <div className="self-start overflow-hidden rounded-lg bg-black">
                {draft.plan.decision === 'photo' ? (
                  // eslint-disable-next-line @next/next/no-img-element -- authenticated private artifact
                  <img
                    src={mediaUrl}
                    alt={draft.plan.hook}
                    className="aspect-[9/16] w-full object-contain"
                  />
                ) : (
                  <video
                    className="aspect-[9/16] w-full"
                    src={mediaUrl}
                    poster={`${mediaUrl}&poster=1`}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label="Private content draft"
                  />
                )}
              </div>
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium">
                    {draft.status === 'approved'
                      ? 'Approved for posting'
                      : 'Ready for review'}
                  </p>
                  <h3 className="mt-1 text-lg font-semibold">
                    {draft.plan.hook}
                  </h3>
                  <p className="text-muted-foreground text-sm">
                    {draft.plan.takeaway}
                  </p>
                </div>
              </div>
            </div>
          )}
          <div className="space-y-3 rounded-xl border p-3 sm:p-4">
            <div>
              <h4 className="text-sm font-semibold">Post caption</h4>
              <p className="text-muted-foreground mt-1 text-sm whitespace-pre-wrap">
                {draft.plan.caption}
              </p>
              {draft.status === 'approved' && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mt-1"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        draft.plan?.caption ?? '',
                      )
                      setCopied(true)
                    } catch {
                      setFault(
                        'Could not copy automatically. Select and copy the caption.',
                      )
                    }
                  }}
                >
                  {copied ? 'Caption copied' : 'Copy caption'}
                </Button>
              )}
            </div>
            {draft.status === 'review' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  void send({
                    action: 'hold',
                    revision: draft.revision,
                  })
                }
              >
                Hold for privacy
              </Button>
            )}
            {draft.status === 'review' && canApprove && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(event) => setReviewed(event.target.checked)}
                  />
                  I checked the video or photo, audio, and caption for customer
                  details.
                </label>
                <Button
                  disabled={
                    busy || !reviewed || pendingRevision === draft.revision
                  }
                  onClick={() =>
                    void send({
                      action: 'approve',
                      revision: draft.revision,
                      privacyReviewed: true,
                    })
                  }
                >
                  Approve for posting
                </Button>
                {pendingRevision === draft.revision && (
                  <span className="text-muted-foreground text-xs">
                    Render your changes before approving.
                  </span>
                )}
              </div>
            )}
            {draft.status === 'approved' && (
              <Button asChild variant="outline">
                <a href={`${mediaUrl}&download=1`}>
                  <Download aria-hidden="true" /> Download approved draft
                </a>
              </Button>
            )}
          </div>
        </div>
      )}

      {draft?.status === 'approved' && (
        <form onSubmit={record} className="grid gap-3 border-t pt-4">
          <h3 className="text-sm font-semibold">
            Published post and organic results
          </h3>
          <label className="grid gap-1 text-sm">
            Channel
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value as Channel)}
              className="bg-background border-input h-9 rounded-md border px-2"
            >
              {Object.entries(channels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div
            className="grid gap-2 sm:grid-cols-3"
            key={`${channel}-${JSON.stringify(posts[channel])}`}
          >
            <label className="grid gap-1 text-sm sm:col-span-3">
              Post link
              <input
                name="url"
                type="url"
                required
                defaultValue={posts[channel]?.url}
                className="bg-background border-input h-9 rounded-md border px-2"
              />
            </label>
            {(
              [
                ['inquiries', 'Local inquiries'],
                ['booked', 'Booked jobs'],
                ['referrals', 'Referrals'],
              ] as const
            ).map(([name, label]) => (
              <label key={name} className="grid gap-1 text-sm">
                {label}
                <input
                  type="number"
                  name={name}
                  min="0"
                  max="100000"
                  step="1"
                  defaultValue={posts[channel]?.[name] ?? 0}
                  required
                  className="bg-background border-input h-9 rounded-md border px-2"
                />
              </label>
            ))}
          </div>
          <Button
            type="submit"
            variant="outline"
            className="justify-self-start"
            disabled={busy}
          >
            Save post and results
          </Button>
          {Object.entries(posts).map(
            ([key, post]) =>
              post && (
                <a
                  key={key}
                  className="text-sm underline"
                  href={post.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {channels[key as Channel]} post
                </a>
              ),
          )}
        </form>
      )}

      {draft !== undefined &&
        !working &&
        eligible > 0 &&
        !Object.keys(posts).length && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void send({
                action: 'generate',
                revision: draft?.revision ?? null,
                note,
              })
            }}
          >
            <label className="grid flex-1 gap-1 text-sm">
              Direction <span className="sr-only">(optional)</span>
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={350}
                placeholder="Optional, e.g. open on the cleaning pass"
                className="bg-background border-input h-9 rounded-md border px-2"
              />
            </label>
            <Button
              type="submit"
              variant={draft?.plan ? 'outline' : 'default'}
              disabled={busy}
            >
              {draft?.plan ? 'Request a new cut' : 'Make a draft'}
            </Button>
          </form>
        )}
    </Card>
  )
}
