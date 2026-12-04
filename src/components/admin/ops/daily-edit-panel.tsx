'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { Clapperboard, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EDIT_FPS } from '@/lib/daily-edit/framing'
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
  getPlayhead,
  seek,
  save,
}: {
  plan: NonNullable<DailyEditView['plan']>
  revision: string
  busy: boolean
  getPlayhead: () => number
  seek: (at: number) => void
  save: (input: DailyFramingInput) => void
}) {
  const [layout, setLayout] = useState(plan.layout)
  const [changes, setChanges] = useState(() =>
    plan.frames.map((frame, key) => ({
      ...frame,
      key,
      at: Number(frame.at.toFixed(3)),
    })),
  )
  const [sourceAudio, setSourceAudio] = useState(plan.sourceAudio)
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

  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault()
        save({
          revision,
          layout,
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
          sourceAudio,
          ...(musicStart === (plan.musicStart ?? 0) ? {} : { musicStart }),
        })
      }}
    >
      <h4 className="text-sm font-semibold">Framing and transitions</h4>
      <label className="grid w-fit gap-1 text-sm">
        Opening frame
        <select
          className={control}
          value={layout}
          disabled={busy}
          onChange={(event) => setLayout(event.target.value as DailyEditLayout)}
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
              setChanges(changes.filter((entry) => entry.key !== change.key))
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
              <div key={frame} className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="min-w-12 rounded border px-1.5 py-1 text-xs underline hover:no-underline"
                  onClick={() => seek(Math.max(0, frame / EDIT_FPS - 0.35))}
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
                      if (event.target.value === 'dissolve') next.add(frame)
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
      <fieldset className="space-y-3 border-t pt-3" disabled={busy}>
        <legend className="pr-2 text-sm font-semibold">On-screen text</legend>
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
                  setStoryText((cues) => cues.filter((cue) => cue.key !== key))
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
      <details className="border-t py-2" open={!!plan.clipEffects?.length}>
        <summary className="cursor-pointer text-sm font-semibold">
          Clip effects
        </summary>
        <div className="mt-2 grid gap-2">
          {[0, ...plan.cuts].map((start, index) => {
            const clip = index + 1
            const end = plan.cuts[index] ?? plan.duration
            const selected = effects.find((item) => item.clip === clip)
            return (
              <div
                key={clip}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
              >
                <button
                  type="button"
                  onClick={() => seek(start)}
                  className="min-w-28 text-left underline hover:no-underline"
                >
                  Clip {clip} · {Number(start.toFixed(2))}–
                  {Number(end.toFixed(2))}s
                </button>
                {(['zoom', 'shadows'] as const).map((effect) => (
                  <label key={effect} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={selected?.[effect] ?? false}
                      aria-label={`${clipEffectLabels[effect]} for clip ${clip}`}
                      onChange={(event) =>
                        toggleEffect(clip, effect, event.target.checked)
                      }
                    />
                    {clipEffectLabels[effect]}
                  </label>
                ))}
              </div>
            )
          })}
        </div>
      </details>
      <div className="space-y-3 border-t pt-3">
        <h5 className="text-sm font-semibold">Sound</h5>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={sourceAudio}
            onChange={(event) => setSourceAudio(event.target.checked)}
          />
          Keep recorded clip audio
        </label>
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
              Uses the next {Number(plan.duration.toFixed(2))} seconds of the
              song.
            </p>
          </>
        )}
      </div>
      <Button type="submit" variant="outline" disabled={busy}>
        Render preview
      </Button>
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
  const [copied, setCopied] = useState(false)
  const player = useRef<HTMLVideoElement>(null)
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
            Content draft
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
        <div
          className="grid gap-4 sm:grid-cols-[minmax(160px,225px)_1fr]"
          key={draft.revision}
        >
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
                ref={player}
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
              <h3 className="mt-1 text-lg font-semibold">{draft.plan.hook}</h3>
              <p className="text-muted-foreground text-sm">
                {draft.plan.takeaway}
              </p>
            </div>
            <div>
              <h4 className="text-sm font-medium">Post caption</h4>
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
            {draft.status === 'review' && draft.plan.decision === 'video' && (
              <FramingEditor
                plan={draft.plan}
                revision={draft.revision}
                busy={busy}
                getPlayhead={() => player.current?.currentTime ?? 0}
                seek={(at) => {
                  if (player.current && Number.isFinite(at))
                    player.current.currentTime = at
                }}
                save={(input) => void send({ action: 'rerender', ...input })}
              />
            )}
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
                  disabled={busy || !reviewed}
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
