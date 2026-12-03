'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Clapperboard, Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  DAILY_EDIT_URL,
  type DailyEditView,
  type EditCommand,
} from '@/lib/daily-edit/shared'

const channels = {
  facebook: 'Facebook',
  youtube: 'YouTube Shorts',
  nextdoor: 'Nextdoor',
} as const
type Channel = keyof typeof channels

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
  const [removeMusic, setRemoveMusic] = useState(false)
  const [reviewed, setReviewed] = useState(false)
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
      setRemoveMusic(false)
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
        <div>
          <h2 id="daily-edit-title" className="font-semibold">
            Content draft
          </h2>
          <p className="text-muted-foreground text-sm">
            {eligible} {eligible === 1 ? 'capture' : 'captures'} cleared for
            editing
          </p>
        </div>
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
          <div className="overflow-hidden rounded-lg bg-black">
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
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  const layout = new FormData(event.currentTarget).get('layout')
                  void send({
                    action: 'rerender',
                    revision: draft.revision,
                    layout: layout === 'full' ? 'full' : 'framed',
                    removeMusic,
                  })
                }}
              >
                <label className="grid gap-1 text-sm">
                  Layout
                  <select
                    className="bg-background border-input h-9 rounded-md border px-2"
                    defaultValue={draft.plan.layout}
                    name="layout"
                  >
                    <option value="framed">Framed story</option>
                    <option value="full">Full-screen action</option>
                  </select>
                </label>
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={removeMusic}
                    onChange={(event) => setRemoveMusic(event.target.checked)}
                  />
                  Remove music
                </label>
                <Button type="submit" variant="outline" disabled={busy}>
                  Render same cut
                </Button>
              </form>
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
