'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { publishingPage } from '@/lib/publishing/shared'
import {
  studioMediaEndpoint,
  type EditSelection,
  type StudioFile,
} from '@/lib/daily-edit/studio-shared'
import { StudioWorkspace } from '@/components/admin/marketing/StudioWorkspace'
import { StudioUploads } from '@/components/admin/marketing/StudioProjectControls'
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Download,
  Maximize,
  Pause,
  Play,
  Scissors,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  EDIT_FPS,
  normalizeFrameChanges,
  shotTimeBounds,
} from '@/lib/daily-edit/framing'
import {
  cutPlaybackRanges,
  describeShotEdit,
  longestRetainedRange,
  mapShotSpans,
  reviseShots,
  trimShotEdge,
  type TrimMode,
} from '@/lib/daily-edit/shot-timeline'
import {
  DailyEditTimeline,
  formatEditTime,
  type TimelineShot,
  type TimelineTracks,
} from './daily-edit-timeline'
import { useCutAudition } from './daily-edit-audition'
import { MusicLibraryDropdown } from './daily-edit-music-library'
import {
  EditorToolStrip,
  studioWorkspaceGrid,
  type EditorSection,
} from './daily-edit-tools'
import {
  DAILY_EDIT_URL,
  DAILY_EDIT_BRAND_ASSETS,
  DAILY_EDIT_MUSIC_URL,
  clipEffectLabels,
  dailyEditLayoutLabels,
  textEntrance,
  textEntranceLabels,
  voiceoverVoice,
  voiceoverVoiceLabels,
  MAX_EDIT_DURATION,
  MAX_FRAME_CHANGES,
  MAX_TIMED_TEXT,
  MAX_TIMED_TEXT_LENGTH,
  MAX_EDIT_HOOK_LENGTH,
  MAX_EDIT_TAKEAWAY_LENGTH,
  MAX_POST_CAPTION_LENGTH,
  MAX_VOICEOVER_LENGTH,
  type ClipEffect,
  type DailyEditLayout,
  type DailyEditLibrary,
  type EditCutaway,
  type DailyFramingInput,
  type DailyEditView,
  type EditCommand,
  type EditChange,
  type TimedText,
  type VoiceoverInput,
} from '@/lib/daily-edit/shared'

const channels = {
  facebook: 'Facebook',
  youtube: 'YouTube Shorts',
  nextdoor: 'Nextdoor',
} as const
type Channel = keyof typeof channels
const emptyLibrary: DailyEditLibrary = { music: [], cutaways: [] }

function FramingEditor({
  plan,
  revision,
  busy,
  mediaUrl,
  change,
  canUndo,
  undo,
  save,
  reportPending,
  endpoint,
  trimMode,
  setTrimMode,
  studio,
  initialSection,
}: {
  plan: NonNullable<DailyEditView['plan']>
  revision: string
  busy: boolean
  mediaUrl: string
  change?: EditChange
  canUndo: boolean
  undo: () => void
  save: (input: DailyFramingInput, section: EditorSection) => void
  reportPending: (revision: string | null) => void
  endpoint: string
  trimMode: TrimMode
  setTrimMode: (mode: TrimMode) => void
  studio?: { project: string; files: StudioFile[]; serviceDates?: string[] }
  initialSection: EditorSection
}) {
  const player = useRef<HTMLVideoElement>(null)
  function setPlayerTime(time: number) {
    if (player.current) player.current.currentTime = time
  }
  const audition = useCutAudition(player, setPlayerTime)
  const [playhead, setPlayhead] = useState(0)
  const [restoredPlayhead, setRestoredPlayhead] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [playerError, setPlayerError] = useState(false)
  const [section, setSection] = useState(initialSection)
  const [sourceFile, setSourceFile] = useState<string>()
  const source = studio?.files.find(({ file }) => file === sourceFile)
  const sourcePreviewUrl =
    source && studio
      ? `${studioMediaEndpoint}?${new URLSearchParams({ project: studio.project, file: source.file })}`
      : undefined
  const [selectedItem, setSelectedItem] = useState<string | null>(null)
  const [library, setLibrary] = useState(emptyLibrary)
  useEffect(() => {
    const cancel = new AbortController()
    void fetch(`${endpoint}&library=1`, { signal: cancel.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: DailyEditLibrary | null) => {
        if (data?.music && data?.cutaways) setLibrary(data)
      })
      .catch(() => {})
    return () => cancel.abort()
  }, [endpoint])
  const [shots, setShots] = useState<TimelineShot[]>(() =>
    plan.shots.map((shot) => ({ ...shot, id: shot.clip })),
  )
  const nextShotId = useRef(plan.shots.length + 1)
  const [selectedId, setSelectedId] = useState(1)
  const [trimError, setTrimError] = useState('')
  const [layout, setLayout] = useState(plan.layout)
  const [changes, setChanges] = useState(() =>
    plan.frames.map((frame, key) => ({
      ...frame,
      key,
      at: Number(frame.at.toFixed(3)),
    })),
  )
  const [musicTrack, setMusicTrack] = useState(plan.musicTrack)
  const [cutaway, setCutaway] = useState(plan.cutaway)
  const [brandCharacter, setBrandCharacter] = useState(
    plan.brandCharacter ?? false,
  )
  const [caption, setCaption] = useState(plan.caption)
  const [thumbnailBrief, setThumbnailBrief] = useState(
    plan.thumbnailBrief ?? '',
  )
  const [removeMusic, setRemoveMusic] = useState(plan.musicMuted)
  const [musicStart, setMusicStart] = useState(plan.musicStart ?? 0)
  const [musicLength, setMusicLength] = useState<number>()
  const soundtrack = useRef<HTMLAudioElement>(null)
  const sampleAudio = useRef<HTMLAudioElement>(null)
  const takeAudio = useRef<HTMLAudioElement>(null)
  const [voicePreviewError, setVoicePreviewError] = useState('')
  const [voiceover, setVoiceover] = useState<VoiceoverInput>(
    () => plan.voiceover ?? { script: '', voice: 'meridian', at: 0 },
  )
  const script = voiceover.script.trim()
  const sameRead =
    script === plan.voiceover?.script &&
    voiceover.voice === plan.voiceover.voice
  const voiceoverDuration = sameRead ? plan.voiceover?.duration : undefined
  const voiceoverChanged = script
    ? !sameRead || voiceover.at !== plan.voiceover?.at
    : !!plan.voiceover
  const stopAudition = useRef<number | null>(null)
  const [dissolves, setDissolves] = useState(
    () =>
      new Set((plan.dissolves ?? []).map((at) => Math.round(at * EDIT_FPS))),
  )
  const [transitionOverrides, setTransitionOverrides] = useState<
    Record<string, boolean>
  >({})
  const nextKey = useRef(plan.frames.length)
  const [storyText, setStoryText] = useState(() =>
    (plan.timedText ?? []).map((cue, key) => ({ ...cue, key })),
  )
  const nextTextKey = useRef(storyText.length)
  const [hook, setHook] = useState(plan.hook)
  const [takeaway, setTakeaway] = useState(plan.takeaway)
  const [effects, setEffects] = useState(plan.clipEffects ?? [])
  const selectedIndex = shots.findIndex(({ id }) => id === selectedId)
  const selected = shots[selectedIndex]!
  const selectedClip = selected.clip
  const originalShot = plan.shots[selectedClip - 1]!
  const selectedEffect = effects.find(({ clip }) => clip === selectedClip)
  const shotsChanged =
    shots.length !== plan.shots.length ||
    shots.some(({ clip, start, end }, index) => {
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
    brandCharacter !== (plan.brandCharacter ?? false) ||
    thumbnailBrief.trim() !== (plan.thumbnailBrief ?? '') ||
    layout !== plan.layout ||
    hook !== plan.hook ||
    takeaway !== plan.takeaway ||
    caption !== plan.caption ||
    musicTrack !== plan.musicTrack ||
    JSON.stringify(cutaway) !== JSON.stringify(plan.cutaway) ||
    musicStart !== plan.musicStart ||
    voiceoverChanged ||
    removeMusic !== plan.musicMuted ||
    !plan.dissolves.every((at) => dissolves.has(Math.round(at * EDIT_FPS))) ||
    dissolves.size !== plan.dissolves.length ||
    Object.keys(transitionOverrides).length > 0 ||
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
      storyText.map(({ start, end, text, animation }) => [
        start,
        end,
        text,
        animation ?? 'none',
      ]),
    ) !==
      JSON.stringify(
        plan.timedText.map(({ start, end, text, animation }) => [
          start,
          end,
          text,
          animation ?? 'none',
        ]),
      ) ||
    JSON.stringify(
      effects
        .filter(({ zoom, shadows }) => zoom || shadows)
        .sort((a, b) => a.clip - b.clip),
    ) !== JSON.stringify([...plan.clipEffects].sort((a, b) => a.clip - b.clip))

  useEffect(() => {
    reportPending(pending ? revision : null)
  }, [pending, reportPending, revision])

  const spans = mapShotSpans(plan.shots, shots)
  const lastSpan = spans.at(-1)!
  const duration = lastSpan.end / EDIT_FPS
  const shownChange = shotsChanged
    ? describeShotEdit(plan.shots, shots)
    : change
  const currentFrame = Math.round(playhead * EDIT_FPS)
  const visibleSpan = spans.find(
    ({ from, to }) => currentFrame >= from && currentFrame < to,
  )
  const timelinePlayhead =
    restoredPlayhead ??
    (visibleSpan
      ? (visibleSpan.at + currentFrame - visibleSpan.from) / EDIT_FPS
      : null)
  const bounds = shotTimeBounds(shots)
  const firstShotEnd = bounds[0]!.end / EDIT_FPS
  const lastShotStart = bounds.at(-1)!.start / EDIT_FPS
  const lastMusicStart =
    musicLength === undefined
      ? undefined
      : Math.max(0, Math.floor((musicLength - duration) * 100) / 100)
  const latestVoiceoverStart = Math.max(
    0,
    Math.floor((duration - (voiceoverDuration ?? 1 / EDIT_FPS)) * 1000) / 1000,
  )
  const canRender =
    !busy && pending && duration >= 4 && duration <= MAX_EDIT_DURATION

  const mapTime = (time: number) => {
    const frame = Math.round(time * EDIT_FPS)
    const span = spans.find(({ from, to }) => from <= frame && frame < to)
    return span ? (span.at + frame - span.from) / EDIT_FPS : null
  }

  const framingByTime = new Map(
    [...changes]
      .sort((a, b) => a.at - b.at)
      .map((entry) => [Math.round(entry.at * EDIT_FPS), entry]),
  )
  const oldClipCuts = new Set(plan.cuts.map((at) => Math.round(at * EDIT_FPS)))
  let timelineLayout = layout
  let resultingFrames: { at: number; layout: DailyEditLayout }[] = changes
  let visibleCutaway = cutaway
  let mappedDissolves = dissolves
  try {
    resultingFrames = normalizeFrameChanges(layout, changes, plan.duration)
    if (shotsChanged) {
      const preview = reviseShots(
        {
          decision: 'video',
          layout,
          frames: resultingFrames,
          dissolves: [...dissolves].map((frame) => frame / EDIT_FPS),
          cutaway,
          hook,
          takeaway,
          caption,
          track: musicTrack,
          reason: '',
          shots: plan.shots.map(({ clip, start, end }) => ({
            asset: clip - 1,
            start,
            end,
          })),
        },
        shots,
        plan.shots.map(({ sourceDuration }) => sourceDuration),
      )
      timelineLayout = preview.layout
      resultingFrames = preview.frames ?? []
      visibleCutaway = preview.cutaway ?? null
      mappedDissolves = new Set(
        (preview.dissolves ?? []).map((at) => Math.round(at * EDIT_FPS)),
      )
    }
  } catch {
    // Keep the inspector usable while a trim or time field is incomplete.
  }
  const transitionPoints = new Map<number, { id: string; label: string }>()
  resultingFrames.forEach(({ at, layout: frameLayout }) => {
    const frame = Math.round(at * EDIT_FPS)
    if (frame <= 0 || frame >= lastSpan.end) return
    const source = spans.find(
      (span) => span.at <= frame && frame < span.at + span.to - span.from,
    )
    const change = source && framingByTime.get(source.from + frame - source.at)
    transitionPoints.set(frame, {
      id: change ? `frame-transition-${change.key}` : `transition-${frame}`,
      label: dailyEditLayoutLabels[frameLayout],
    })
  })
  bounds.slice(1).forEach(({ start }, index) => {
    transitionPoints.set(start, {
      id: `join-${shots[index]!.id}-${shots[index + 1]!.id}`,
      label: `Shot ${index + 1} → ${index + 2}`,
    })
  })
  const transitionBoundaries = [
    0,
    ...[...transitionPoints.keys()].sort((a, b) => a - b),
    Math.round(duration * EDIT_FPS),
  ]
  const transitions = [...transitionPoints]
    .sort(([a], [b]) => a - b)
    .map(([frame, item]) => {
      const index = transitionBoundaries.indexOf(frame)
      const canDissolve =
        frame - transitionBoundaries[index - 1]! >= 2 &&
        transitionBoundaries[index + 1]! - frame >= 2
      return {
        ...item,
        frame,
        canDissolve,
        dissolve:
          canDissolve &&
          (transitionOverrides[item.id] ?? mappedDissolves.has(frame)),
      }
    })
  const soundtrackTitle =
    library.music.find(({ id }) => id === musicTrack)?.title ??
    musicTrack ??
    'Choose soundtrack'
  const cutawayTitle =
    library.cutaways.find(({ id }) => id === visibleCutaway?.id)?.title ??
    visibleCutaway?.id

  const control = 'bg-background border-input h-9 rounded-md border px-2'
  const options = Object.entries(dailyEditLayoutLabels).map(
    ([value, label]) => (
      <option key={value} value={value}>
        {label}
      </option>
    ),
  )
  function moveChange(oldAt: number, nextAt: number) {
    const previous = Math.round(oldAt * EDIT_FPS)
    if (!dissolves.has(previous) || oldClipCuts.has(previous)) return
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
    audition.stop()
    const time = Math.min(plan.duration, Math.max(0, at))
    video.currentTime = time
    setPlayhead(time)
    setRestoredPlayhead(null)
  }

  function seekTimeline(time: number) {
    const frame = Math.min(
      Math.round(duration * EDIT_FPS) - 1,
      Math.round(time * EDIT_FPS),
    )
    const index = spans.findIndex(
      ({ start, end }) => frame >= start && frame < end,
    )
    const span = spans[index]
    if (!span) return
    setSelectedId(shots[index]!.id)
    const retainedEnd = span.at + span.to - span.from
    const oldFrame = Math.min(
      Math.max(span.from, span.to - 1),
      span.from + Math.max(0, frame - span.at),
    )
    seek(oldFrame / EDIT_FPS)
    if (frame < span.at || frame >= retainedEnd) {
      player.current?.pause()
      setRestoredPlayhead(frame / EDIT_FPS)
    }
  }

  function inspectItem(
    nextSection: EditorSection,
    id: string,
    at?: number,
    inspectorId = id,
  ) {
    if (at !== undefined) seekTimeline(at)
    setSection(nextSection)
    setSelectedItem(id)
    window.requestAnimationFrame(() =>
      document
        .getElementById(`edit-inspect-${inspectorId}`)
        ?.scrollIntoView({ block: 'nearest' }),
    )
  }

  function setCutawayClip(id: string) {
    const asset = library.cutaways.find((entry) => entry.id === id)
    if (!asset) return
    const length = Math.min(
      2,
      asset.durationSeconds,
      plan.duration - 1 / EDIT_FPS,
    )
    setCutaway({
      id,
      at: Math.max(0, Math.min(getPlayhead(), plan.duration - length)),
      from: 0,
      duration: length,
    })
  }

  function updateCutaway(patch: Partial<EditCutaway>) {
    setCutaway((current) => current && { ...current, ...patch })
  }

  function getPlayhead() {
    return player.current?.currentTime ?? 0
  }

  function selectShot(id: number, inspect = true) {
    const index = shots.findIndex((item) => item.id === id)
    if (index < 0) return
    setSelectedId(id)
    setSection((current) => (current === 'effects' ? current : 'shots'))
    setSelectedItem(null)
    setTrimError('')
    if (inspect) seekTimeline(spans[index]!.start / EDIT_FPS)
  }

  function moveShot(id: number, target: number) {
    audition.stop()
    setShots((current) => {
      const from = current.findIndex((shot) => shot.id === id)
      if (from < 0 || target === from || target < 0 || target >= current.length)
        return current
      const next = [...current]
      const [moved] = next.splice(from, 1)
      next.splice(target, 0, moved!)
      return next
    })
    selectShot(id, false)
  }

  function trimShot(
    id: number,
    edge: 'start' | 'end',
    value: number,
    clamp = false,
  ) {
    const index = shots.findIndex((shot) => shot.id === id)
    if (index < 0) return false
    try {
      const next = trimShotEdge(
        plan.shots,
        shots,
        index,
        edge,
        value,
        trimMode,
        clamp,
      )
      if (next === shots) return true
      const shot = next[index]!
      const saved = plan.shots[shot.clip - 1]!
      setShots(next)
      setTrimError('')
      const usingRestoredFootage =
        shot[edge] < saved.start || shot[edge] > saved.end
      const at =
        (plan.cuts[shot.clip - 2] ?? 0) +
        Math.max(
          0,
          Math.min(
            saved.end - saved.start - 1 / EDIT_FPS,
            shot[edge] - saved.start - (edge === 'end' ? 1 / EDIT_FPS : 0),
          ),
        )
      seek(at)
      if (usingRestoredFootage) {
        const bounds = shotTimeBounds(next)[index]!
        player.current?.pause()
        setRestoredPlayhead(
          (edge === 'end' ? bounds.end - 1 : bounds.start) / EDIT_FPS,
        )
      }
      return true
    } catch (error) {
      setTrimError((error as Error).message)
      return false
    }
  }

  const sourcePlayhead =
    restoredPlayhead !== null
      ? selected.start +
        restoredPlayhead -
        bounds[selectedIndex]!.start / EDIT_FPS
      : originalShot.start + playhead - (plan.cuts[selectedClip - 2] ?? 0)

  const splitAt =
    originalShot.start +
    Math.round((sourcePlayhead - originalShot.start) * EDIT_FPS) / EDIT_FPS
  const canSplit =
    shots.length < 8 &&
    splitAt >= selected.start + 0.5 &&
    splitAt <= selected.end - 0.5

  function splitShot() {
    if (!canSplit) return
    audition.stop()
    const id = nextShotId.current++
    setShots((items) =>
      items.flatMap((shot) =>
        shot.id === selectedId
          ? [
              { ...shot, end: splitAt },
              { ...shot, id, start: splitAt },
            ]
          : [shot],
      ),
    )
    setSelectedId(id)
    setTrimError('')
  }

  function removeShot() {
    if (shots.length < 2) return
    audition.stop()
    setShots(shots.filter(({ id }) => id !== selectedId))
    setSelectedId((shots[selectedIndex + 1] ?? shots[selectedIndex - 1])!.id)
    setTrimError('')
  }

  function playCutPreview() {
    if (audition.active) {
      audition.stop()
      return
    }
    const at = timelinePlayhead ?? 0
    const joins = spans.slice(1).map((span) => span.start / EDIT_FPS)
    const closest = joins.sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]
    const selectedTransition = transitions.find(({ id }) => id === selectedItem)
    const center = selectedTransition
      ? selectedTransition.frame / EDIT_FPS
      : (shownChange?.at ?? closest ?? at)
    audition.start(cutPlaybackRanges(spans, center))
  }

  function playVoiceSample() {
    const audio = sampleAudio.current
    if (!audio) return
    setVoicePreviewError('')
    audition.stop()
    player.current?.pause()
    soundtrack.current?.pause()
    takeAudio.current?.pause()
    audio.currentTime = 0
    void audio
      .play()
      .catch(() => setVoicePreviewError('Could not play the voice preview.'))
  }

  const tracks: TimelineTracks = {
    framing: [{ at: 0, layout: timelineLayout }, ...resultingFrames].map(
      ({ at, layout: frameLayout }, index) => {
        const frame = Math.round(at * EDIT_FPS)
        const source = spans.find(
          ({ start, end }) => frame >= start && frame < end,
        )
        const sourceAt = source
          ? Math.min(
              Math.max(source.from, source.to - 1),
              source.from + Math.max(0, frame - source.at),
            )
          : 0
        const sourceChange = [...framingByTime].findLast(
          ([from]) => from <= sourceAt,
        )?.[1]
        const inspectorId = sourceChange
          ? `frame-${sourceChange.key}`
          : 'opening-frame'
        const id = `frame-block-${frame}`
        const label = dailyEditLayoutLabels[frameLayout]
        return {
          id,
          label: at === 0 ? `Opening frame · ${label}` : `Frame · ${label}`,
          display: label,
          start: at,
          end: resultingFrames[index]?.at ?? duration,
          onSelect: () => inspectItem('framing', id, at, inspectorId),
        }
      },
    ),
    transitions: transitions.map(({ id, label, frame, dissolve }) => ({
      id,
      label: `${dissolve ? 'Dissolve' : 'Cut'} · ${label} at ${(frame / EDIT_FPS).toFixed(2)}s`,
      transition: dissolve ? 'dissolve' : 'cut',
      start: frame / EDIT_FPS,
      onSelect: () => inspectItem('transitions', id, frame / EDIT_FPS),
    })),
    text: [
      {
        id: 'opening-text',
        label: `Opening text · ${hook}`,
        display: hook || 'Opening',
        start: 0,
        end: firstShotEnd,
        onSelect: () => inspectItem('text', 'opening-text', 0),
      },
      ...storyText.flatMap(({ key, start, end, text }) => {
        const range = longestRetainedRange(
          spans,
          Math.round(start * EDIT_FPS),
          Math.round(end * EDIT_FPS),
          true,
        )
        if (!range || range.end <= range.start) return []
        const at = range.start / EDIT_FPS
        const id = `text-${key}`
        return [
          {
            id,
            label: `Timed text · ${text || 'New line'}`,
            display: text || 'New line',
            row: 1,
            start: at,
            end: range.end / EDIT_FPS,
            onSelect: () => inspectItem('text', id, at),
          },
        ]
      }),
      ...(!storyText.length
        ? [
            {
              id: 'add-text',
              label: 'Add timed text',
              row: 1,
              start: 0,
              end: duration,
              onSelect: () => {
                addText()
                inspectItem('text', 'add-text')
              },
            },
          ]
        : []),
      {
        id: 'closing-text',
        label: `Closing text · ${takeaway}`,
        display: takeaway || 'Closing',
        row: 2,
        start: lastShotStart,
        end: duration,
        onSelect: () => inspectItem('text', 'closing-text', lastShotStart),
      },
    ],
    cutaway: [
      {
        id: 'cutaway',
        label: cutawayTitle ?? 'Choose cutaway',
        start: visibleCutaway?.at ?? 0,
        end: visibleCutaway
          ? visibleCutaway.at + visibleCutaway.duration
          : duration,
        onSelect: () => inspectItem('cutaway', 'cutaway', visibleCutaway?.at),
      },
    ],
    music: [
      {
        id: 'soundtrack',
        label:
          musicTrack && removeMusic
            ? `${soundtrackTitle} · Muted`
            : soundtrackTitle,
        start: 0,
        end: duration,
        onSelect: () => inspectItem('audio', 'soundtrack'),
      },
    ],
    voiceover: [
      {
        id: 'voiceover',
        label: script
          ? `Voiceover · ${voiceoverVoiceLabels[voiceover.voice]}`
          : 'Add voiceover',
        display: script
          ? voiceoverVoiceLabels[voiceover.voice]
          : 'Add voiceover',
        start: script ? Math.min(voiceover.at, latestVoiceoverStart) : 0,
        end:
          script && voiceoverDuration
            ? Math.min(duration, voiceover.at + voiceoverDuration)
            : duration,
        onSelect: () =>
          inspectItem(
            'voiceover',
            'voiceover',
            script ? voiceover.at : undefined,
          ),
      },
    ],
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        save(
          {
            revision,
            layout,
            ...(shotsChanged
              ? {
                  shots: shots.map(({ clip, start, end }) => ({
                    clip,
                    start,
                    end,
                  })),
                }
              : {}),
            frames: changes.map(({ at, layout }) => ({ at, layout })),
            timelineDissolves: transitions
              .filter(({ dissolve }) => dissolve)
              .map(({ frame }) => frame / EDIT_FPS),
            timedText: storyText.map(({ start, end, text, animation }) => ({
              start,
              end,
              text,
              ...(animation && animation !== 'none' && { animation }),
            })),
            story: {
              hook,
              takeaway,
              ...(caption !== plan.caption && { caption }),
            },
            ...(thumbnailBrief.trim() !== (plan.thumbnailBrief ?? '') && {
              thumbnailBrief: thumbnailBrief.trim(),
            }),
            ...(brandCharacter !== (plan.brandCharacter ?? false) && {
              brandCharacter,
            }),
            ...(JSON.stringify(cutaway) !== JSON.stringify(plan.cutaway) && {
              cutaway,
            }),
            ...(musicTrack && musicTrack !== plan.musicTrack && { musicTrack }),
            ...(voiceoverChanged && {
              voiceover: script ? { ...voiceover, script } : null,
            }),
            clipEffects: effects.filter(({ zoom, shadows }) => zoom || shadows),
            removeMusic,
            ...(musicStart === (plan.musicStart ?? 0) ? {} : { musicStart }),
          },
          section,
        )
      }}
      onInvalidCapture={(event) => {
        const target = event.target as HTMLElement
        const tab = target.closest<HTMLElement>('[data-edit-section]')?.dataset
          .editSection
        if (
          tab === 'framing' ||
          tab === 'text' ||
          tab === 'audio' ||
          tab === 'voiceover' ||
          tab === 'cutaway'
        ) {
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
          disabled={!canRender}
          className="bg-emerald-800 text-white hover:bg-emerald-900 dark:bg-emerald-300 dark:text-emerald-950 dark:hover:bg-emerald-200"
        >
          Render preview
        </Button>
      </div>
      {(shownChange || canUndo) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
          <span>{shownChange?.summary ?? 'Last saved change'}</span>
          {canUndo && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || pending}
              onClick={undo}
            >
              <Undo2 aria-hidden="true" /> Undo last saved edit
            </Button>
          )}
        </div>
      )}
      <EditorToolStrip
        active={section}
        onSelect={(tool) => {
          setSection(tool)
          setSelectedItem(null)
        }}
      />
      <div
        className={
          studio
            ? studioWorkspaceGrid
            : 'grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(245px,0.44fr)]'
        }
      >
        {studio && (
          <StudioUploads
            project={studio.project}
            files={studio.files}
            serviceDates={studio.serviceDates}
            activeFile={sourceFile}
            selectFile={setSourceFile}
            preview={
              source &&
              sourcePreviewUrl && (
                <div key={source.file} className="mt-3 border-t pt-3">
                  <p className="text-muted-foreground mb-1 truncate text-xs">
                    {source.name}
                  </p>
                  {source.kind === 'video' ? (
                    <video
                      src={sourcePreviewUrl}
                      aria-label={`Source clip ${source.name}`}
                      controls
                      muted
                      playsInline
                      preload="metadata"
                      className="aspect-video w-full rounded-md bg-black object-contain"
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- this is an authenticated source preview
                    <img
                      src={sourcePreviewUrl}
                      alt={source.name}
                      className="aspect-video w-full rounded-md bg-black object-contain"
                    />
                  )}
                </div>
              )
            }
          />
        )}
        <div className="grid min-w-0 gap-2">
          <div className="overflow-hidden rounded-xl border border-[#344744] bg-[#101b1a] text-[#eaf4ee]">
            <div className="flex items-center justify-between gap-2 border-b border-[#273936] px-3 py-2 text-xs">
              <h4 className="font-semibold">Video preview</h4>
              <span className="text-[#b6c8c2]">
                {audition.active
                  ? 'Cut timing preview'
                  : restoredPlayhead !== null
                    ? 'New footage on render'
                    : pending
                      ? 'Last render'
                      : '9:16'}
              </span>
            </div>
            <div className="flex min-h-60 items-center justify-center bg-[radial-gradient(ellipse_at_top,#263b34,#111b1a_74%)] p-2 sm:p-3">
              <video
                ref={player}
                className="aspect-[9/16] h-[clamp(14rem,42vh,24rem)] w-auto max-w-full rounded-md bg-black object-contain shadow-xl ring-1 ring-white/10"
                src={mediaUrl}
                poster={`${mediaUrl}&poster=1`}
                playsInline
                preload="metadata"
                aria-label="Private content draft"
                onLoadedMetadata={() => {
                  const query = new URLSearchParams(window.location.search)
                  const at = query.get('at')
                  if (at !== null && query.get('revision') === revision)
                    seek(Number(at))
                }}
                onTimeUpdate={(event) => {
                  const video = event.currentTarget
                  setPlayhead(video.currentTime)
                  if (typeof video.requestVideoFrameCallback !== 'function')
                    audition.advance(video.currentTime)
                }}
                onPlay={() => {
                  sampleAudio.current?.pause()
                  takeAudio.current?.pause()
                  setPlaying(true)
                  setRestoredPlayhead(null)
                }}
                onPause={() => setPlaying(false)}
                onEnded={() => audition.stop()}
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
                  if (audition.active) audition.stop()
                  else if (video.paused)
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
                max={Math.round(plan.duration * EDIT_FPS)}
                step={1}
                value={Math.round(playhead * EDIT_FPS)}
                aria-label="Preview playhead"
                aria-valuetext={`${playhead.toFixed(2)} seconds`}
                className="min-w-0 flex-1 accent-[#bce9cf]"
                onChange={(event) =>
                  seek(event.target.valueAsNumber / EDIT_FPS)
                }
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
            <div className="flex flex-wrap items-center gap-2 border-t border-[#273936] px-3 py-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-[#eaf4ee] hover:bg-white/10 hover:text-white"
                onClick={playCutPreview}
              >
                {audition.active ? 'Stop cut preview' : 'Play around the cut'}
              </Button>
              {pending && (
                <span className="text-xs text-[#b6c8c2]">
                  Quick playback uses the last render’s picture and sound.
                </span>
              )}
            </div>
            {playerError && (
              <p role="alert" className="px-3 pb-2 text-xs text-[#ffe1bd]">
                Preview could not play. Reload the page to try again.
              </p>
            )}
          </div>
        </div>
        <div
          aria-label="Editing controls"
          role="region"
          className={
            studio
              ? 'bg-card min-w-0 rounded-xl border lg:col-span-full xl:col-span-1 xl:max-h-[33rem] xl:overflow-y-auto'
              : 'bg-card min-w-0 rounded-xl border'
          }
        >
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
              Drag the shot edges to trim, or split the shot at the playhead.
            </p>
            {originalShot.sourceDuration === undefined && (
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={pending || busy}
              >
                Load original clip lengths
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
              {(['start', 'end'] as const).map((edge) => (
                <label
                  key={edge}
                  className="grid min-w-0 gap-1 text-xs font-medium"
                >
                  {edge === 'start' ? 'Source in' : 'Source out'}
                  <input
                    key={`${selectedId}-${selected[edge]}`}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    defaultValue={selected[edge]}
                    className={`${control} w-full tabular-nums`}
                    disabled={
                      busy ||
                      (trimMode === 'roll' &&
                        (edge === 'start'
                          ? selectedIndex === 0
                          : selectedIndex === shots.length - 1))
                    }
                    onBlur={(event) => {
                      const input = event.currentTarget
                      if (!trimShot(selectedId, edge, input.valueAsNumber))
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
                  (trimMode === 'roll' && selectedIndex === 0) ||
                  sourcePlayhead <= selected.start ||
                  sourcePlayhead > selected.end - 0.5
                }
                onClick={() => trimShot(selectedId, 'start', sourcePlayhead)}
              >
                Set in at playhead
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={
                  busy ||
                  (trimMode === 'roll' && selectedIndex === shots.length - 1) ||
                  sourcePlayhead < selected.start + 0.5 ||
                  sourcePlayhead >= selected.end
                }
                onClick={() => trimShot(selectedId, 'end', sourcePlayhead)}
              >
                Set out at playhead
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !canSplit}
                onClick={splitShot}
              >
                <Scissors aria-hidden="true" /> Split at playhead
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || shots.length < 2}
                onClick={removeShot}
              >
                <Trash2 aria-hidden="true" /> Remove shot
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
                onClick={() => moveShot(selectedId, selectedIndex - 1)}
              >
                <ArrowUp aria-hidden="true" /> Earlier
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="Move shot later"
                disabled={busy || selectedIndex === shots.length - 1}
                onClick={() => moveShot(selectedId, selectedIndex + 1)}
              >
                <ArrowDown aria-hidden="true" /> Later
              </Button>
            </div>
            {shotsChanged && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  audition.stop()
                  setShots(
                    plan.shots.map((shot) => ({ ...shot, id: shot.clip })),
                  )
                  setSelectedId(1)
                  setTrimError('')
                }}
              >
                Reset shot changes
              </Button>
            )}
          </section>
          <section
            id="daily-edit-section-effects"
            hidden={section !== 'effects'}
            className="space-y-3 p-3 sm:p-4"
          >
            <p className="text-muted-foreground text-xs">
              Shot {selectedIndex + 1} of {shots.length}
            </p>
            <fieldset className="grid gap-3" disabled={busy}>
              <legend className="mb-2 text-sm font-semibold">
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
            <p className="text-muted-foreground text-xs">
              Select another shot on the timeline to change its effects.
            </p>
          </section>
          <section
            id="daily-edit-section-framing"
            data-edit-section="framing"
            hidden={section !== 'framing'}
            className="space-y-3 p-3 sm:p-4"
          >
            <h4 className="text-sm font-semibold">Framing</h4>
            <label
              id="edit-inspect-opening-frame"
              className="grid w-fit scroll-mt-16 gap-1 text-sm"
            >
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
              <div
                key={change.key}
                id={`edit-inspect-frame-${change.key}`}
                className="flex scroll-mt-16 flex-wrap items-end gap-2"
              >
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
          </section>
          <section
            id="daily-edit-section-transitions"
            hidden={section !== 'transitions'}
            className="space-y-2 p-3 sm:p-4"
          >
            <h4 className="text-sm font-semibold">Transitions</h4>
            {transitions.length > 0 ? (
              <div className="grid gap-2">
                {transitions.map(
                  ({ id, frame, label, canDissolve, dissolve }) => (
                    <label
                      key={id}
                      id={`edit-inspect-${id}`}
                      className={`flex scroll-mt-16 flex-wrap items-center gap-2 rounded-md p-2 text-sm ${selectedItem === id ? 'bg-muted ring-primary ring-1' : ''}`}
                    >
                      <span>
                        {label} · {(frame / EDIT_FPS).toFixed(2)}s
                      </span>
                      <select
                        className={control}
                        aria-label={`Transition at ${(frame / EDIT_FPS).toFixed(2)} seconds, ${label}`}
                        value={dissolve ? 'dissolve' : 'cut'}
                        disabled={busy}
                        onChange={(event) => {
                          const next = event.target.value === 'dissolve'
                          setTransitionOverrides((current) => {
                            const updated = { ...current }
                            if (mappedDissolves.has(frame) === next)
                              delete updated[id]
                            else updated[id] = next
                            return updated
                          })
                        }}
                      >
                        <option value="cut">Hard cut</option>
                        <option value="dissolve" disabled={!canDissolve}>
                          Short dissolve
                        </option>
                      </select>
                    </label>
                  ),
                )}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                Add a second shot or a framing change to place a transition.
              </p>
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
              <label
                id="edit-inspect-opening-text"
                className="grid scroll-mt-16 gap-1 text-sm"
              >
                Opening
                <input
                  type="text"
                  value={hook}
                  onChange={(event) => setHook(event.target.value)}
                  className={control}
                  maxLength={MAX_EDIT_HOOK_LENGTH}
                  required={!plan.manual}
                />
              </label>
              {storyText.map(({ key, start, end, text, animation }, index) => (
                <div
                  key={key}
                  id={`edit-inspect-text-${key}`}
                  className="scroll-mt-16 space-y-2 rounded-md border p-2"
                >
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
                      Entrance
                      <select
                        className={control}
                        value={animation ?? 'none'}
                        onChange={(event) =>
                          updateText(key, {
                            animation: textEntrance.parse(event.target.value),
                          })
                        }
                      >
                        {textEntrance.options.map((style) => (
                          <option key={style} value={style}>
                            {textEntranceLabels[style]}
                          </option>
                        ))}
                      </select>
                    </label>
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
              <label
                id="edit-inspect-closing-text"
                className="grid scroll-mt-16 gap-1 text-sm"
              >
                Closing
                <input
                  type="text"
                  value={takeaway}
                  onChange={(event) => setTakeaway(event.target.value)}
                  className={control}
                  maxLength={MAX_EDIT_TAKEAWAY_LENGTH}
                  required={!plan.manual}
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                id="edit-inspect-add-text"
                onClick={addText}
                disabled={storyText.length === MAX_TIMED_TEXT}
              >
                Add text at playhead
              </Button>
              <label className="grid gap-1 text-sm">
                Post caption
                <textarea
                  className="border-input bg-background min-h-20 rounded-md border p-2"
                  maxLength={MAX_POST_CAPTION_LENGTH}
                  value={caption}
                  required={!plan.manual && caption !== plan.caption}
                  onChange={(event) => setCaption(event.target.value)}
                />
              </label>
            </fieldset>
          </section>
          <section
            id="daily-edit-section-cutaway"
            data-edit-section="cutaway"
            hidden={section !== 'cutaway'}
            className="space-y-3 p-3 sm:p-4"
          >
            <label
              id="edit-inspect-cutaway"
              className="grid scroll-mt-16 gap-1 text-sm"
            >
              Cutaway clip
              <select
                className={`${control} w-full max-w-md`}
                value={cutaway?.id ?? ''}
                disabled={busy}
                onChange={(event) => {
                  if (event.target.value) setCutawayClip(event.target.value)
                  else setCutaway(null)
                }}
              >
                <option value="">No cutaway</option>
                {cutaway &&
                  !library.cutaways.some(({ id }) => id === cutaway.id) && (
                    <option value={cutaway.id}>{cutaway.id}</option>
                  )}
                {library.cutaways.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            {cutaway && (
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    {
                      key: 'at',
                      label: 'Starts in video (seconds)',
                      min: 0,
                      max: plan.duration - cutaway.duration,
                    },
                    {
                      key: 'from',
                      label: 'Starts in source (seconds)',
                      min: 0,
                      max: 120,
                    },
                    {
                      key: 'duration',
                      label: 'Length (seconds)',
                      min: 0.5,
                      max: 4,
                    },
                  ] as const
                ).map(({ key, label, min, max }) => (
                  <label key={key} className="grid gap-1 text-sm">
                    {label}
                    <input
                      type="number"
                      className={`${control} w-28`}
                      min={min}
                      max={max}
                      step="any"
                      value={cutaway[key]}
                      disabled={busy}
                      required
                      onChange={(event) =>
                        updateCutaway({ [key]: Number(event.target.value) })
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </section>
          <section
            id="daily-edit-section-voiceover"
            data-edit-section="voiceover"
            hidden={section !== 'voiceover'}
            className="space-y-3 p-3 sm:p-4"
          >
            <fieldset
              id="edit-inspect-voiceover"
              disabled={busy}
              className="space-y-3"
            >
              <label className="grid gap-1 text-sm">
                Narration voice
                <select
                  className={control}
                  value={voiceover.voice}
                  onChange={(event) => {
                    sampleAudio.current?.pause()
                    takeAudio.current?.pause()
                    setVoicePreviewError('')
                    setVoiceover({
                      ...voiceover,
                      voice: voiceoverVoice.parse(event.target.value),
                    })
                  }}
                >
                  {voiceoverVoice.options.map((voice) => (
                    <option key={voice} value={voice}>
                      {voiceoverVoiceLabels[voice]}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={playVoiceSample}
                >
                  <Play aria-hidden="true" /> Preview voice
                </Button>
              </div>
              <audio
                ref={sampleAudio}
                src={`/daily-edit-voices/${voiceover.voice}.mp3`}
                preload="none"
              />
              {voiceoverDuration !== undefined && (
                <audio
                  ref={takeAudio}
                  src={`${endpoint}&media=${revision}&voiceover=1`}
                  preload="none"
                  controls
                  aria-label="Saved narration"
                  className="w-full"
                  onPlay={() => {
                    sampleAudio.current?.pause()
                    audition.stop()
                    player.current?.pause()
                    soundtrack.current?.pause()
                  }}
                />
              )}
              {voicePreviewError && (
                <p role="status" className="text-muted-foreground text-xs">
                  {voicePreviewError}
                </p>
              )}
              <label className="grid gap-1 text-sm">
                Script
                <textarea
                  className="border-input bg-background min-h-20 w-full rounded-md border px-2 py-1.5"
                  value={voiceover.script}
                  maxLength={MAX_VOICEOVER_LENGTH}
                  placeholder="Watch what happens on the first pass."
                  onChange={(event) =>
                    setVoiceover({ ...voiceover, script: event.target.value })
                  }
                />
              </label>
              {script && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid gap-1 text-sm">
                    Start (seconds)
                    <input
                      type="number"
                      min={0}
                      max={latestVoiceoverStart}
                      step="any"
                      required
                      className={`${control} w-24`}
                      value={voiceover.at}
                      onChange={(event) =>
                        setVoiceover({
                          ...voiceover,
                          at: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const at = Math.min(
                        timelinePlayhead ?? 0,
                        latestVoiceoverStart,
                      )
                      setVoiceover({ ...voiceover, at: Number(at.toFixed(3)) })
                    }}
                  >
                    Use playhead
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={!canRender || !script || sameRead}
                >
                  Generate voiceover
                </Button>
                {script && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setVoiceover({ ...voiceover, script: '' })}
                  >
                    Remove voiceover
                  </Button>
                )}
              </div>
            </fieldset>
          </section>
          <section
            id="daily-edit-section-audio"
            data-edit-section="audio"
            hidden={section !== 'audio'}
            className="space-y-3 p-3 sm:p-4"
          >
            <label
              id="edit-inspect-soundtrack"
              className="grid scroll-mt-16 gap-1 text-sm"
            >
              Soundtrack
              <select
                className={`${control} w-full max-w-md`}
                value={musicTrack ?? ''}
                disabled={busy}
                onChange={(event) => {
                  setMusicTrack(event.target.value)
                  setMusicStart(0)
                  setMusicLength(undefined)
                  setRemoveMusic(false)
                }}
              >
                {!musicTrack && (
                  <option value="" disabled>
                    Choose an approved track
                  </option>
                )}
                {musicTrack &&
                  !library.music.some(({ id }) => id === musicTrack) && (
                    <option value={musicTrack}>{soundtrackTitle}</option>
                  )}
                {library.music.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={removeMusic}
                disabled={busy || !musicTrack}
                onChange={(event) => setRemoveMusic(event.target.checked)}
              />
              Mute music
            </label>
            {!removeMusic && musicTrack && (
              <>
                <audio
                  key={musicTrack}
                  ref={soundtrack}
                  aria-label="Audition soundtrack"
                  src={`${DAILY_EDIT_MUSIC_URL}/${encodeURIComponent(musicTrack)}?trim=1`}
                  className="w-full max-w-md"
                  controls
                  controlsList="nodownload"
                  preload="metadata"
                  onLoadedMetadata={(event) => {
                    const duration = event.currentTarget.duration
                    if (Number.isFinite(duration)) setMusicLength(duration)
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
                      stopAudition.current = musicStart + duration
                      void audio.play().catch(() => {
                        stopAudition.current = null
                      })
                    }}
                  >
                    Play selection
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">
                  Uses the next {Number(duration.toFixed(2))} seconds of the
                  song.
                </p>
              </>
            )}
          </section>
        </div>
      </div>
      <DailyEditTimeline
        shots={shots}
        selectedId={selectedId}
        duration={duration}
        extent={Math.max(duration, plan.duration)}
        playhead={timelinePlayhead}
        tracks={tracks}
        selectedItem={selectedItem}
        trimMode={trimMode}
        setTrimMode={(mode) => {
          setTrimError('')
          setTrimMode(mode)
        }}
        editAt={shownChange?.at}
        thumbnails={
          plan.hasThumbnails
            ? { url: `${mediaUrl}&strip=1`, count: plan.shots.length }
            : undefined
        }
        busy={busy}
        selectShot={selectShot}
        moveShot={moveShot}
        trimShot={trimShot}
        seek={seekTimeline}
      />
      {shotsChanged && (
        <p role="status" className="text-muted-foreground px-1 text-xs">
          {duration < 4
            ? 'Keep at least four seconds of footage to render.'
            : 'Render preview to check the new cut with updated text, transitions, and music.'}
        </p>
      )}
      <details className="rounded-xl border p-3 sm:p-4">
        <summary className="cursor-pointer text-sm font-semibold">
          Thumbnail direction
        </summary>
        <label className="mt-3 grid gap-1.5 text-sm">
          Nano Banana brief
          <textarea
            className="border-input bg-background min-h-16 w-full rounded-md border px-3 py-2"
            value={thumbnailBrief}
            maxLength={250}
            placeholder="Example: Make the blue cleaning head the focus, with huge white and gold lettering."
            onChange={(event) => setThumbnailBrief(event.target.value)}
            disabled={busy}
          />
        </label>
      </details>
      <BrandAssets
        characterControl={
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={brandCharacter}
              disabled={busy}
              onChange={(event) => setBrandCharacter(event.target.checked)}
            />
            Add Sasquatch to the final two seconds
          </label>
        }
      />
    </form>
  )
}

function BrandAssets({
  characterControl,
}: {
  characterControl?: React.ReactNode
}) {
  return (
    <details className="rounded-xl border p-3 sm:p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Brand assets
      </summary>
      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap gap-3">
          {DAILY_EDIT_BRAND_ASSETS.map(({ label, path }) => (
            <Button key={path} asChild size="sm" variant="outline">
              <a href={path} download>
                <Download aria-hidden="true" /> {label}
              </a>
            </Button>
          ))}
        </div>
        {characterControl}
      </div>
    </details>
  )
}

export function DailyEditPanel({
  selection,
  eligible,
  canApprove,
  studioFiles,
  studioServiceDates,
}: {
  selection: EditSelection
  eligible: number
  canApprove: boolean
  studioFiles?: StudioFile[]
  studioServiceDates?: string[]
}) {
  const { project, date } = selection
  const query = project ? `project=${project}` : `date=${date}`
  const endpoint = `${DAILY_EDIT_URL}?${query}`
  const [draft, setDraft] = useState<DailyEditView | null>()
  const [fault, setFault] = useState('')
  const [assemble, setAssemble] = useState(false)
  const [initialSection, setInitialSection] = useState<EditorSection>('shots')
  const [busy, setBusy] = useState(false)
  const [trimMode, setTrimMode] = useState<TrimMode>('ripple')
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
      setAssemble(false)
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
  const showWorkspace = !!project && (!draft?.plan || assemble)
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
            {project ? 'Video editor' : 'Daily Edit'}
          </h2>
          <p className="text-muted-foreground text-sm">
            {eligible}{' '}
            {project
              ? eligible === 1
                ? 'source file'
                : 'source files'
              : eligible === 1
                ? 'cleared capture'
                : 'cleared captures'}
          </p>
        </div>
        <MusicLibraryDropdown endpoint={endpoint} />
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
      {draft?.status === 'failed' && draft.canUndo && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            void send({ action: 'undo', revision: draft.revision })
          }
        >
          <Undo2 aria-hidden="true" /> Restore the previous cut
        </Button>
      )}
      {fault && (
        <p role="alert" className="text-destructive text-sm">
          {fault}
        </p>
      )}

      {project && studioFiles && showWorkspace && (
        <StudioWorkspace
          project={project}
          files={studioFiles}
          serviceDates={studioServiceDates}
          busy={busy || working || !draft?.revision}
          render={(shots, section) => {
            if (!draft) return
            setInitialSection(section)
            void send({ action: 'assemble', revision: draft.revision, shots })
          }}
        />
      )}

      {project && draft?.plan && !Object.keys(posts).length && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => setAssemble(!assemble)}
        >
          {assemble ? 'Back to saved preview' : 'Assemble a new cut'}
        </Button>
      )}

      {draft?.plan && !showWorkspace && (
        <div className="space-y-4" key={draft.revision}>
          {draft.status === 'review' && draft.plan.decision === 'video' ? (
            <FramingEditor
              plan={draft.plan}
              revision={draft.revision}
              busy={busy}
              mediaUrl={mediaUrl}
              change={draft.change}
              canUndo={draft.canUndo ?? false}
              undo={() =>
                void send({ action: 'undo', revision: draft.revision })
              }
              save={(input, section) => {
                setInitialSection(section)
                void send({ action: 'rerender', ...input })
              }}
              reportPending={setPendingRevision}
              endpoint={endpoint}
              studio={
                project && studioFiles
                  ? {
                      project,
                      files: studioFiles,
                      serviceDates: studioServiceDates,
                    }
                  : undefined
              }
              initialSection={initialSection}
              trimMode={trimMode}
              setTrimMode={setTrimMode}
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
          {draft.status === 'approved' && draft.plan.decision === 'video' && (
            <BrandAssets />
          )}
          {draft.plan.decision === 'video' && draft.plan.hasYouTubeCovers && (
            <details className="rounded-xl border p-3 sm:p-4">
              <summary className="cursor-pointer text-sm font-semibold">
                YouTube thumbnails
              </summary>
              <div className="mt-4 grid items-start gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                {(
                  [
                    {
                      format: 'landscape',
                      label: 'YouTube video',
                      aspect: 'aspect-video',
                    },
                    {
                      format: 'short',
                      label: 'YouTube Short',
                      aspect: 'aspect-[9/16]',
                    },
                  ] as const
                ).map(({ format, label, aspect }) => (
                  <figure className="grid gap-2" key={format}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- authenticated private artifact */}
                    <img
                      src={`${mediaUrl}&thumbnail=${format}`}
                      alt={`${label} thumbnail`}
                      loading="lazy"
                      className={`w-full rounded-lg border bg-black object-contain ${aspect}`}
                    />
                    <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        {label}
                        <span className="text-muted-foreground block text-xs">
                          {draft.plan?.nanoBananaCovers?.includes(format)
                            ? 'Nano Banana'
                            : 'Sightings template'}
                        </span>
                      </span>
                      {draft.status === 'approved' && (
                        <Button variant="outline" size="sm" asChild>
                          <a
                            href={`${mediaUrl}&thumbnail=${format}&download=1`}
                          >
                            <Download aria-hidden="true" /> Download JPEG
                          </a>
                        </Button>
                      )}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </details>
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
              <>
                <Button asChild variant="outline">
                  <a href={`${mediaUrl}&download=1`}>
                    <Download aria-hidden="true" /> Download approved draft
                  </a>
                </Button>
                <Button variant="outline" asChild>
                  <Link
                    href={
                      project
                        ? `${publishingPage}?project=${project}`
                        : publishingPage
                    }
                  >
                    Open Publishing Queue
                  </Link>
                </Button>
              </>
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
              variant={project || draft?.plan ? 'outline' : 'default'}
              disabled={busy}
            >
              {project
                ? 'Make an automatic draft'
                : draft?.plan
                  ? 'Request a new cut'
                  : 'Make a draft'}
            </Button>
          </form>
        )}
    </Card>
  )
}
