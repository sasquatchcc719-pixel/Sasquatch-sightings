'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarClock,
  Check,
  Copy,
  Download,
  ExternalLink,
  Plus,
  Send,
} from 'lucide-react'
import { FinishedVideoRename } from '@/components/admin/marketing/FinishedVideoRename'
import { Button } from '@/components/ui/button'
import { createClient } from '@/supabase/client'
import { DAILY_EDIT_BUCKET } from '@/lib/daily-edit/shared'
import {
  contentStudioPage,
  studioFinishedUrl,
} from '@/lib/daily-edit/studio-shared'
import {
  publishingApi,
  publishingPage,
  type AccountLookupChannel,
  accountLookupChannel,
  type AuthorizedPublishingAccount,
  type Channel,
  type DraftView,
  finishedVideoMaxBytes,
  finishedVideoMaxMb,
  finishedVideoTitleMaxLength,
  type FinishedVideo,
} from '@/lib/publishing/shared'
import type { channelsForPublishing } from '@/lib/publishing/queue'

type ApprovedProject = { id: string; title: string; revision: string }
type Target = Awaited<ReturnType<typeof channelsForPublishing>>[number]
type QueueData = {
  channels: Target[]
  drafts: DraftView[]
  finishedVideos: FinishedVideo[]
  testAvailable: boolean
}
const field =
  'block w-full rounded-md border border-input bg-background px-3 py-2 text-sm'
const card = 'rounded-xl border border-border bg-card p-4 sm:p-5'
const statuses: Record<DraftView['status'], string> = {
  draft: 'Needs approval',
  approved: 'Approved',
  scheduled: 'Scheduled',
  sending: 'Sending',
  processing: 'Platform processing',
  live: 'Live',
  private: 'Private confirmation',
  manual: 'Manual handoff',
  failed: 'Failed',
  uncertain: 'Delivery unconfirmed',
  held: 'On hold',
}

function localPath(url: string) {
  const { pathname, search } = new URL(url)
  return pathname + search
}

async function api<T>(suffix = '', body?: object): Promise<T> {
  const response = await fetch(
    publishingApi + suffix,
    body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  )
  const result = await response.json()
  if (!response.ok)
    throw new Error(result.error || 'The publishing queue is unavailable.')
  return result
}

export function PublishingQueue({
  owner,
  test,
  initialDraft,
  initialProject,
  approvedProjects = [],
  connection,
}: {
  owner: boolean
  test: boolean
  initialDraft?: string
  initialProject?: string
  approvedProjects?: ApprovedProject[]
  connection?: 'authorized' | 'failed'
}) {
  const cache = useQueryClient()
  const [selected, select] = useState(initialDraft)
  const [form, setForm] = useState<'new' | 'edit' | null>(
    initialProject && !initialDraft ? 'new' : null,
  )
  const [channel, setChannel] = useState<Channel>()
  const [when, setWhen] = useState('')
  const [copied, setCopied] = useState(false)
  const suffix = test ? '?test=1' : ''
  const queue = useQuery({
    queryKey: ['publishing', test],
    queryFn: () => api<QueueData>(suffix),
    refetchInterval: 15_000,
  })
  const detail = useQuery({
    queryKey: ['publishing-draft', selected],
    queryFn: () =>
      api<{ draft: DraftView }>(`?draft=${encodeURIComponent(selected!)}`),
    enabled: Boolean(selected),
    refetchInterval: 15_000,
  })
  const action = useMutation({
    mutationFn: (body: object) =>
      api<{
        draft?: DraftView
        verified?: {
          label: string
          receiptId: string | null
          receiptLink: string | null
        }
      }>('', body),
    onSuccess: async ({ draft }) => {
      if (draft) {
        cache.setQueryData(['publishing-draft', draft.id], { draft })
        select(draft.id)
        setForm(null)
      }
      await cache.invalidateQueries({ queryKey: ['publishing', test] })
    },
  })
  const data = queue.data
  const draft =
    detail.data?.draft?.test === test ? detail.data.draft : undefined
  const rows =
    data?.drafts.filter((item) => !channel || item.channel === channel) ?? []
  const target = data?.channels.find((item) => item.channel === channel)
  const error = action.error || queue.error || detail.error
  const openDraft = (id: string) => {
    select(id)
    setForm(null)
    setWhen('')
    setCopied(false)
    action.reset()
  }
  const run = (command: 'approve' | 'publish', at?: string) => {
    if (draft)
      action.mutate({
        action: command,
        id: draft.id,
        revision: draft.revision,
        at,
      })
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {test ? 'Private mock queue' : 'From finished edit to publishing'}
          </h2>
          <p className="text-muted-foreground text-sm">
            {test
              ? 'Synthetic media and simulated receipts. No platform connection.'
              : 'Prepare and approve each post for its destination account.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(test || data?.testAvailable) && (
            <Button variant="outline" asChild>
              <Link href={test ? publishingPage : `${publishingPage}?test=1`}>
                {test ? 'Business queue' : 'Private mock queue'}
              </Link>
            </Button>
          )}
          <Button
            onClick={() => {
              action.reset()
              setForm('new')
            }}
            disabled={!data}
          >
            <Plus aria-hidden="true" /> New draft
          </Button>
        </div>
      </div>

      {connection && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {connection === 'authorized'
            ? 'Provider authorized. Verify the exact destination under Business accounts.'
            : 'The account connection could not be completed. Open Business accounts to try again.'}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="border-destructive/50 rounded-lg border p-3 text-sm"
        >
          {error.message}
        </p>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(15rem,0.85fr)_minmax(0,2fr)]">
        <aside className="space-y-4">
          {owner && !test && (
            <>
              <FinishedVideoUpload />
              {data && (
                <div className={card}>
                  <h3 className="mb-3 font-semibold">Finished videos</h3>
                  {data.finishedVideos.length ? (
                    <ul className="divide-y">
                      {data.finishedVideos.slice(0, 5).map((video) => (
                        <li
                          key={video.key}
                          className="flex flex-wrap items-center gap-2 py-2"
                        >
                          <Link
                            href={studioFinishedUrl(video.key)}
                            className="min-w-0 flex-1 text-sm font-medium break-words hover:underline"
                          >
                            {video.title}
                          </Link>
                          <FinishedVideoRename
                            video={video}
                            onSaved={(saved) => {
                              cache.setQueryData<QueueData>(
                                ['publishing', false],
                                (current) =>
                                  current && {
                                    ...current,
                                    finishedVideos: current.finishedVideos.map(
                                      (item) =>
                                        item.key === saved.key ? saved : item,
                                    ),
                                  },
                              )
                              void cache.invalidateQueries({
                                queryKey: ['publishing', false],
                              })
                            }}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      No finished videos yet.
                    </p>
                  )}
                  {data.finishedVideos.length > 0 && (
                    <Link
                      href={`${contentStudioPage}#studio-finished`}
                      className="text-muted-foreground mt-2 inline-block text-sm underline"
                    >
                      View all finished videos
                    </Link>
                  )}
                </div>
              )}
            </>
          )}
          <div className={card}>
            <label
              htmlFor="publishing-channel"
              className="mb-2 block text-sm font-medium"
            >
              Channel
            </label>
            <select
              id="publishing-channel"
              className={field}
              value={channel ?? ''}
              onChange={(event) =>
                setChannel(
                  (event.target.value || undefined) as Channel | undefined,
                )
              }
            >
              <option value="">All channels</option>
              {data?.channels.map((item) => (
                <option key={item.channel} value={item.channel}>
                  {item.label}
                </option>
              ))}
            </select>
            {target && (
              <p className="text-muted-foreground mt-3 text-sm break-words">
                {target.accountLabel ?? 'Account not selected'} ·{' '}
                {target.mode === 'mock'
                  ? 'Mock'
                  : target.mode === 'api'
                    ? 'Connected'
                    : 'Manual'}
              </p>
            )}
          </div>
          {owner && data && !test && (
            <AccountSettings
              channels={data.channels}
              pending={action.isPending}
              verified={action.data?.verified}
              onSave={action.mutate}
            />
          )}
          <div className={card}>
            <h3 className="mb-3 font-semibold">Drafts</h3>
            {queue.isPending ? (
              <p className="text-muted-foreground text-sm">Loading drafts…</p>
            ) : rows.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No drafts in this view.
              </p>
            ) : (
              <ul className="space-y-2">
                {rows.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={selected === item.id}
                      onClick={() => openDraft(item.id)}
                      className="hover:bg-muted aria-pressed:border-primary w-full rounded-lg border p-3 text-left"
                    >
                      <span className="block text-sm font-medium">
                        {item.destination?.channelLabel ??
                          data?.channels.find(
                            (entry) => entry.channel === item.channel,
                          )?.label}{' '}
                        · {item.date}
                      </span>
                      <span className="text-muted-foreground block truncate text-sm">
                        {item.title || item.caption}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {statuses[item.status]}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        {form && data ? (
          <div className={card}>
            <h3 className="mb-4 font-semibold">
              {form === 'edit' ? 'Revise draft' : 'Prepare draft'}
            </h3>
            <DraftForm
              key={form === 'edit' ? draft?.revision : 'new'}
              draft={form === 'edit' ? draft : undefined}
              channels={data.channels}
              finishedVideos={data.finishedVideos}
              approvedProjects={approvedProjects}
              initialProject={initialProject}
              test={test}
              defaultChannel={channel}
              pending={action.isPending}
              onSave={action.mutate}
              onCancel={() => setForm(null)}
            />
          </div>
        ) : draft ? (
          <div className={card}>
            <div className="mb-4 flex flex-wrap justify-between gap-2">
              <div>
                <h3 className="font-semibold">
                  {draft.destination?.channelLabel ??
                    data?.channels.find(
                      (item) => item.channel === draft.channel,
                    )?.label}{' '}
                  · {draft.date}
                </h3>
                <p className="text-muted-foreground text-sm break-all">
                  {draft.destination
                    ? `${draft.destination.accountLabel} (${draft.destination.accountId})`
                    : 'Select the exact business account, then revise this draft.'}
                </p>
              </div>
              <span className="self-start rounded-full border px-3 py-1 text-xs font-medium">
                {statuses[draft.status]}
              </span>
            </div>
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(12rem,0.8fr)_minmax(0,1.2fr)]">
              <div className="overflow-hidden rounded-lg bg-black">
                {draft.mediaKind === 'video' ? (
                  <video
                    key={draft.revision}
                    controls
                    playsInline
                    preload="metadata"
                    className="mx-auto block max-h-[30rem] w-full"
                    src={localPath(draft.preview)}
                  />
                ) : (
                  // The private media route requires a signed-in browser session.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className="mx-auto block max-h-[30rem] w-full object-contain"
                    src={localPath(draft.preview)}
                    alt="Exact photo for this post"
                  />
                )}
              </div>
              <div className="min-w-0 space-y-3 text-sm">
                {draft.title && (
                  <h4 className="font-semibold">{draft.title}</h4>
                )}
                <p className="break-words whitespace-pre-wrap">
                  {draft.caption}
                </p>
                {draft.link && (
                  <p className="break-all">
                    <span className="font-medium">
                      {draft.channel === 'google_business'
                        ? 'Learn more'
                        : 'Post link'}{' '}
                    </span>
                    <a
                      className="underline"
                      href={draft.link}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {draft.link}
                    </a>
                  </p>
                )}
                {(draft.test || draft.channel === 'youtube') && (
                  <p className="text-muted-foreground">
                    Visibility · {draft.visibility}
                  </p>
                )}
                {draft.schedule && (
                  <p>
                    Scheduled for{' '}
                    {new Date(draft.schedule).toLocaleString(undefined, {
                      timeZoneName: 'short',
                    })}
                  </p>
                )}
                {draft.message && <p>{draft.message}</p>}
                {draft.platformId && (
                  <p className="text-muted-foreground break-all">
                    Post ID · {draft.platformId}
                  </p>
                )}
                {draft.permalink && (
                  <a
                    className="inline-flex items-center gap-1 underline"
                    href={draft.permalink}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open platform receipt{' '}
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                )}
                {draft.destination && (
                  <p>
                    <a
                      className="underline"
                      href={draft.destination.composerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Destination posting screen
                    </a>
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {['draft', 'approved', 'scheduled', 'held'].includes(
                draft.status,
              ) && (
                <Button
                  variant="outline"
                  onClick={() => {
                    action.reset()
                    setForm('edit')
                  }}
                >
                  Revise draft
                </Button>
              )}
              {owner && draft.status === 'draft' && (
                <Button
                  disabled={!draft.destination || action.isPending}
                  onClick={() => run('approve')}
                >
                  <Check aria-hidden="true" /> Approve this version
                </Button>
              )}
              {owner && ['approved', 'scheduled'].includes(draft.status) && (
                <>
                  <Button
                    disabled={action.isPending}
                    onClick={() => run('publish')}
                  >
                    <Send aria-hidden="true" />
                    {draft.destination?.mode === 'manual'
                      ? 'Ready for manual posting'
                      : draft.test
                        ? 'Send private mock'
                        : 'Queue now'}
                  </Button>
                  <label className="sr-only" htmlFor="publishing-schedule">
                    Post date and time, local timezone
                  </label>
                  <input
                    className={field.replace('w-full', 'w-auto')}
                    id="publishing-schedule"
                    type="datetime-local"
                    value={when}
                    onChange={(event) => setWhen(event.target.value)}
                  />
                  <Button
                    variant="outline"
                    disabled={!when || action.isPending}
                    onClick={() => run('publish', new Date(when).toISOString())}
                  >
                    <CalendarClock aria-hidden="true" /> Schedule
                  </Button>
                </>
              )}
            </div>
            {draft.pack && (
              <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
                <span className="mr-1 text-sm font-medium">
                  Manual posting pack
                </span>
                <Button variant="outline" asChild>
                  <a href={localPath(draft.pack.download)}>
                    <Download aria-hidden="true" /> Download media
                  </a>
                </Button>
                <Button
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(draft.pack!.caption)
                      setCopied(true)
                    } catch {
                      setCopied(false)
                    }
                  }}
                >
                  <Copy aria-hidden="true" />{' '}
                  {copied ? 'Copied' : 'Copy caption'}
                </Button>
                <Button variant="outline" asChild>
                  <a
                    href={draft.pack.postingScreen}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open posting screen <ExternalLink aria-hidden="true" />
                  </a>
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className={card}>
            <p className="text-muted-foreground text-sm">
              {selected && detail.isPending
                ? 'Loading draft…'
                : 'Select a draft to review its media, copy, and destination.'}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

function FinishedVideoUpload() {
  const cache = useQueryClient()
  const [file, setFile] = useState<File>()
  const [title, setTitle] = useState('')
  const upload = useMutation({
    mutationFn: async ({ file, title }: { file: File; title: string }) => {
      if (
        !/\.mp4$/i.test(file.name) ||
        !file.size ||
        file.size > finishedVideoMaxBytes
      )
        throw new Error(`Choose an MP4 up to ${finishedVideoMaxMb} MB.`)
      const digest = await crypto.subtle.digest(
        'SHA-256',
        await file.arrayBuffer(),
      )
      const sha256 = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
      const slot = await api<{ key: string; path: string; token: string }>('', {
        action: 'upload-video',
        title,
        bytes: file.size,
        sha256,
      })
      const { error } = await createClient()
        .storage.from(DAILY_EDIT_BUCKET)
        .uploadToSignedUrl(
          slot.path,
          slot.token,
          file.slice(0, file.size, 'video/mp4'),
          {
            cacheControl: '0',
          },
        )
      try {
        const { video } = await api<{ video: FinishedVideo }>('', {
          action: 'verify-video',
          key: slot.key,
          sha256,
        })
        return video.title
      } catch {
        if (error)
          throw new Error('Upload failed. Select the MP4 and try again.')
        throw new Error(
          'The saved MP4 could not be verified. Try the same file again.',
        )
      }
    },
    onSuccess: () =>
      cache.invalidateQueries({ queryKey: ['publishing', false] }),
  })

  return (
    <details className={card}>
      <summary className="cursor-pointer font-semibold">
        Upload finished video
      </summary>
      <form
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (file && title.trim() && !upload.isPending && !upload.isSuccess)
            upload.mutate({ file, title: title.trim() })
        }}
      >
        <label className="block space-y-1 text-sm">
          <span>Finished MP4, up to {finishedVideoMaxMb} MB</span>
          <input
            name="video"
            type="file"
            accept=".mp4,video/mp4"
            className={field}
            required
            disabled={upload.isPending}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              setFile(file)
              setTitle(
                file
                  ? file.name
                      .replace(/\.mp4$/i, '')
                      .trim()
                      .slice(0, finishedVideoTitleMaxLength) || 'Finished video'
                  : '',
              )
              upload.reset()
            }}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Video name</span>
          <input
            name="title"
            className={field}
            maxLength={finishedVideoTitleMaxLength}
            value={title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            disabled={upload.isPending || upload.isSuccess}
            required
          />
        </label>
        <Button
          type="submit"
          size="sm"
          disabled={
            !file || !title.trim() || upload.isPending || upload.isSuccess
          }
        >
          {upload.isPending ? 'Uploading…' : 'Upload privately'}
        </Button>
        {upload.error && (
          <p role="alert" className="text-destructive text-sm">
            {upload.error.message}
          </p>
        )}
        {upload.data && (
          <p role="status" className="text-sm">
            {upload.data} was saved under Finished videos below.
          </p>
        )}
      </form>
    </details>
  )
}

function DraftForm({
  draft,
  channels,
  finishedVideos,
  approvedProjects,
  initialProject,
  test,
  defaultChannel,
  pending,
  onSave,
  onCancel,
}: {
  draft?: DraftView
  channels: Target[]
  finishedVideos: FinishedVideo[]
  approvedProjects: ApprovedProject[]
  initialProject?: string
  test: boolean
  defaultChannel?: Channel
  pending: boolean
  onSave: (value: object) => void
  onCancel: () => void
}) {
  const [channel, setChannel] = useState(
    draft?.channel ?? defaultChannel ?? 'google_business',
  )
  const [source, setSource] = useState(
    draft
      ? draft.studioProject
        ? `project:${draft.studioProject}`
        : (draft.finishedVideo ?? '')
      : initialProject
        ? `project:${initialProject}`
        : '',
  )
  const studioProject = source.startsWith('project:')
    ? source.slice(8)
    : undefined
  const project = approvedProjects.find(({ id }) => id === studioProject)
  const finishedVideo = studioProject ? '' : source
  const upload = finishedVideos.find(({ key }) => key === finishedVideo)
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        const value = (key: string) => String(fields.get(key) ?? '')
        onSave({
          action: 'prepare',
          date: studioProject
            ? undefined
            : ((draft?.finishedVideo ? draft.date : upload?.date) ??
              value('date')),
          studioProject,
          sourceRevision: draft?.sourceRevision ?? project?.revision,
          finishedVideo: finishedVideo || undefined,
          channel,
          test,
          revision: draft?.revision,
          mediaKind:
            channel === 'google_business'
              ? 'photo'
              : channel === 'youtube' || finishedVideo
                ? 'video'
                : value('mediaKind') || undefined,
          title:
            value('title') ||
            draft?.title ||
            upload?.title ||
            project?.title ||
            undefined,
          caption: value('caption'),
          link: value('link') || undefined,
          visibility: test
            ? 'private'
            : channel === 'youtube'
              ? value('visibility')
              : 'public',
        })
      }}
    >
      {!test &&
        (approvedProjects.length > 0 ||
          studioProject ||
          (channel !== 'google_business' && finishedVideos.length > 0)) && (
          <label className="block space-y-1 text-sm">
            <span>Media source</span>
            <select
              className={field}
              value={source}
              disabled={Boolean(draft)}
              onChange={(event) => setSource(event.target.value)}
            >
              <option value="">Approved Daily Edit</option>
              {studioProject && !project && (
                <option value={source}>Original Content Studio project</option>
              )}
              {approvedProjects.map((item) => (
                <option key={item.id} value={`project:${item.id}`}>
                  {item.title} · Content Studio
                </option>
              ))}
              {channel !== 'google_business' &&
                finishedVideos.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.title} · {item.date}
                  </option>
                ))}
            </select>
          </label>
        )}
      <div className="grid gap-3 sm:grid-cols-2">
        {!finishedVideo && !studioProject && (
          <label className="space-y-1 text-sm">
            <span>{test ? 'Mock edit date' : 'Approved Daily Edit date'}</span>
            <input
              name="date"
              type="date"
              className={field}
              required
              defaultValue={draft?.date}
              readOnly={Boolean(draft)}
            />
          </label>
        )}
        <label className="space-y-1 text-sm">
          <span>Channel</span>
          <select
            className={field}
            value={channel}
            disabled={Boolean(draft)}
            onChange={(event) => {
              const next = event.target.value as Channel
              setChannel(next)
              if (next === 'google_business' && finishedVideo) setSource('')
            }}
          >
            {channels.map((item) => (
              <option key={item.channel} value={item.channel}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!finishedVideo &&
        channel !== 'google_business' &&
        channel !== 'youtube' && (
          <label className="block space-y-1 text-sm">
            <span>Media</span>
            <select
              className={field}
              name="mediaKind"
              defaultValue={draft?.mediaKind ?? ''}
            >
              <option value="">Use approved edit format</option>
              <option value="photo">Still photo</option>
              <option value="video">Finished video</option>
            </select>
          </label>
        )}
      {channel === 'youtube' && (
        <label className="block space-y-1 text-sm">
          <span>Title</span>
          <input
            name="title"
            className={field}
            defaultValue={draft?.title ?? upload?.title ?? project?.title}
            maxLength={100}
            required
          />
        </label>
      )}
      <label className="block space-y-1 text-sm">
        <span>Caption{channel === 'youtube' ? ' or description' : ''}</span>
        <textarea
          name="caption"
          className={field}
          rows={5}
          defaultValue={draft?.caption}
          maxLength={5000}
          required
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>
          {channel === 'google_business'
            ? 'Learn more link'
            : 'Post link (optional)'}
        </span>
        <input
          type="url"
          name="link"
          className={field}
          required={channel === 'google_business'}
          placeholder="https://"
          defaultValue={draft?.link ?? ''}
        />
      </label>
      {channel === 'youtube' && !test && (
        <label className="block space-y-1 text-sm">
          <span>Visibility</span>
          <select
            className={field}
            name="visibility"
            defaultValue={draft?.visibility ?? 'public'}
          >
            <option value="public">Public</option>
            <option value="private">Private</option>
          </select>
        </label>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          Save draft
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

function AuthorizedAccountPicker({
  channel,
  pending,
  onSelect,
}: {
  channel: AccountLookupChannel
  pending: boolean
  onSelect: (account: AuthorizedPublishingAccount) => void
}) {
  const [selected, setSelected] = useState('')
  const lookup = useMutation({
    mutationFn: () =>
      api<{ accounts: AuthorizedPublishingAccount[] }>(`?accounts=${channel}`),
    onSuccess: () => setSelected(''),
  })
  const accounts = lookup.data?.accounts
  const account = accounts?.find(({ accountId }) => accountId === selected)
  return (
    <div className="mt-3 space-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending || lookup.isPending}
        onClick={() => lookup.mutate()}
      >
        {lookup.isPending ? 'Looking up accounts…' : 'Find authorized accounts'}
      </Button>
      {lookup.isError && (
        <p role="alert" className="text-sm">
          {lookup.error.message}
        </p>
      )}
      {accounts?.length === 0 && (
        <p role="status" className="text-sm">
          The provider returned no authorized accounts for this sign-in.
        </p>
      )}
      {!!accounts?.length && !lookup.isPending && (
        <>
          <label className="block space-y-1 text-sm">
            <span>Authorized account</span>
            <select
              className={field}
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="" disabled>
                Choose an account
              </option>
              {accounts.map(({ accountId, label, detail }) => (
                <option key={accountId} value={accountId}>
                  {detail ? `${label} (${detail})` : label}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            size="sm"
            disabled={!account || pending}
            onClick={() => {
              if (account) onSelect(account)
            }}
          >
            Verify and use this account
          </Button>
        </>
      )}
    </div>
  )
}

function AccountSettings({
  channels,
  pending,
  onSave,
  verified,
}: {
  channels: Target[]
  pending: boolean
  onSave: (value: object) => void
  verified?: {
    label: string
    receiptId: string | null
    receiptLink: string | null
  }
}) {
  const [channel, setChannel] = useState<Channel>('google_business')
  const target = channels.find((item) => item.channel === channel)!
  return (
    <details className={card}>
      <summary className="cursor-pointer font-semibold">
        Business accounts
      </summary>
      <label className="mt-3 block space-y-1 text-sm">
        <span>Destination channel</span>
        <select
          value={channel}
          className={field}
          onChange={(event) => setChannel(event.target.value as Channel)}
        >
          {channels.map((item) => (
            <option key={item.channel} value={item.channel}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      {target.oauthProvider && (
        <form
          className="mt-3"
          action={`${publishingApi}/connect/${target.oauthProvider}`}
          method="post"
        >
          <Button type="submit" variant="outline" size="sm">
            {target.credentialsReady
              ? 'Reconnect provider'
              : `Connect ${target.oauthProvider === 'meta' ? 'Meta' : target.label}`}
          </Button>
        </form>
      )}
      {target.credentialsReady &&
        accountLookupChannel.safeParse(channel).success && (
          <AuthorizedAccountPicker
            key={`authorized:${channel}`}
            channel={accountLookupChannel.parse(channel)}
            pending={pending}
            onSelect={({ accountId, label }) =>
              onSave({
                action: 'destination',
                channel,
                mode: 'api',
                accountId,
                accountLabel: label,
                composerUrl: target.composer,
              })
            }
          />
        )}
      {verified && (
        <div role="status" className="mt-3 space-y-1 text-sm break-all">
          <p>Verified {verified.label}</p>
          {verified.receiptId && <p>Existing post ID · {verified.receiptId}</p>}
          {verified.receiptLink && (
            <a
              className="underline"
              href={verified.receiptLink}
              target="_blank"
              rel="noreferrer"
            >
              Open existing live post
            </a>
          )}
        </div>
      )}
      <form
        key={`destination:${channel}:${target.accountId ?? ''}:${target.mode}`}
        className="mt-3 space-y-3"
        onSubmit={(event) => {
          event.preventDefault()
          const fields = new FormData(event.currentTarget)
          onSave({
            action: 'destination',
            channel,
            mode: fields.get('mode'),
            accountId: fields.get('accountId'),
            accountLabel: fields.get('accountLabel'),
            composerUrl: fields.get('composerUrl'),
            channelLabel: fields.get('channelLabel') ?? undefined,
          })
        }}
      >
        {channel === 'eighth' && (
          <label className="block space-y-1 text-sm">
            <span>Channel name</span>
            <input
              name="channelLabel"
              className={field}
              defaultValue={target.label}
              maxLength={55}
              required
            />
          </label>
        )}
        <label className="block space-y-1 text-sm">
          <span>Business account name</span>
          <input
            name="accountLabel"
            className={field}
            defaultValue={target.accountLabel ?? ''}
            maxLength={150}
            required
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>
            {channel === 'google_business'
              ? 'Google account ID / location ID'
              : 'Exact account ID or handle'}
          </span>
          <input
            name="accountId"
            className={field}
            defaultValue={target.accountId ?? ''}
            maxLength={170}
            required
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Posting screen</span>
          <input
            required
            name="composerUrl"
            type="url"
            className={field}
            defaultValue={target.composer}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Posting method</span>
          <select name="mode" className={field} defaultValue={target.mode}>
            <option value="manual">Manual posting pack</option>
            {target.credentialsReady && (
              <option value="api">Verify and use connected account</option>
            )}
          </select>
        </label>
        {!!target.directMedia.length && !target.credentialsReady && (
          <p className="text-muted-foreground text-xs">
            Provider authorization is needed for direct posting.
          </p>
        )}
        <Button disabled={pending} size="sm" type="submit">
          Save destination
        </Button>
      </form>
    </details>
  )
}
