'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Copy,
  History,
  Radio,
  RefreshCw,
} from 'lucide-react'
import type { HarryActivity } from '@/lib/harry/activity'
import shared from '../routine-calendar/calendar.module.css'
import styles from './activity.module.css'

const statuses = {
  approval: 'Approval needed',
  question: 'Question',
  blocked: 'Blocked',
  running: 'In progress',
  waiting: 'Waiting',
  completed: 'Completed',
  failed: 'Failed',
  no_update: 'No update',
  unknown: 'Status unknown',
} as const
const time = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Denver',
})
const syncRequest =
  'Sync my private Harry dashboard in Sightings. Use your own Activity and Scheduled views. Send verified approvals, work, and recent runs using save_harry_activity_snapshot, and saved routines with factual task descriptions using save_harry_routine_snapshot. When either source is incomplete, send verified data with complete=false and a coverageNote. For partial Activity, omit attention or work if its individual list is incomplete. Send saved Custom rules with save_harry_rules_snapshot only if you can see their complete list. Use the actual collection time. Omit raw prompts, run outputs, credentials, and hidden rules. Show me the receipts.'

type Row = {
  id: string
  title: string
  summary?: string
  url?: string
  status: keyof typeof statuses
  updatedAt?: string
  at?: string
}

function ActivityRows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className={shared.empty}>{empty}</p>
  return (
    <ul className={styles.rows}>
      {rows.map(({ id, title, summary, status, updatedAt, at, url }) => {
        const date = at ?? updatedAt
        return (
          <li key={id}>
            <div>
              {url ? (
                <a href={url} target="_blank" rel="noreferrer">
                  {title} <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              ) : (
                <h3>{title}</h3>
              )}
              {summary && <p>{summary}</p>}
            </div>
            <div className={styles.meta}>
              <span data-status={status}>{statuses[status]}</span>
              {date && (
                <time dateTime={date}>{time.format(new Date(date))}</time>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function ActivityDashboard({
  snapshot,
  loadFailed,
}: {
  snapshot: { syncedAt: string; data: HarryActivity } | null
  loadFailed: boolean
}) {
  const router = useRouter()
  const [copied, setCopied] = useState(false)
  const [failuresOnly, setFailuresOnly] = useState(false)
  const history = [...(snapshot?.data.runs ?? [])]
    .filter((run) => !failuresOnly || run.status === 'failed')
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh()
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [router])

  const waiting = loadFailed
    ? 'Refresh to try again.'
    : 'Awaiting Harry’s first activity sync.'
  const partial = Boolean(snapshot?.data.coverageNote)

  return (
    <section className={shared.calendar} aria-labelledby="harry-activity-title">
      <div className={shared.heading}>
        <div>
          <h1 id="harry-activity-title">Activity</h1>
          <p>Mountain Time</p>
        </div>
        <div className={shared.headingActions}>
          <button
            type="button"
            className={shared.chatButton}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(syncRequest)
                setCopied(true)
              } catch {
                window.prompt('Copy this request for Harry', syncRequest)
              }
            }}
          >
            {copied ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            {copied ? 'Request copied' : 'Copy sync request'}
          </button>
          <div className={shared.syncStatus}>
            <span className={shared.syncLight} data-live={Boolean(snapshot)} />
            <span>
              {snapshot ? (
                <>
                  Last synced{' '}
                  <time dateTime={snapshot.syncedAt}>
                    {time.format(new Date(snapshot.syncedAt))}
                  </time>
                </>
              ) : loadFailed ? (
                'Sync status unavailable'
              ) : (
                'Awaiting first sync'
              )}
            </span>
            <button
              type="button"
              aria-label="Refresh activity"
              onClick={() => router.refresh()}
            >
              <RefreshCw size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      {snapshot?.data.coverageNote && (
        <p className={shared.coverage}>
          <strong>Partial sync.</strong> {snapshot.data.coverageNote}
        </p>
      )}
      <div className={styles.columns}>
        <section className={shared.panel} aria-labelledby="harry-attention">
          <div className={shared.panelHeading}>
            <CircleAlert size={18} aria-hidden="true" />
            <h2 id="harry-attention">Needs you</h2>
            {snapshot && (
              <span className={shared.count}>
                {snapshot.data.attention.length}
              </span>
            )}
          </div>
          <ActivityRows
            rows={snapshot?.data.attention ?? []}
            empty={
              snapshot
                ? partial
                  ? 'No decisions or approvals shown in this sync.'
                  : 'No decisions or approvals are waiting.'
                : waiting
            }
          />
        </section>
        <section className={shared.panel} aria-labelledby="harry-current-work">
          <div className={shared.panelHeading}>
            <Radio size={18} aria-hidden="true" />
            <h2 id="harry-current-work">Work in progress</h2>
            {snapshot && (
              <span className={shared.count}>{snapshot.data.work.length}</span>
            )}
          </div>
          <ActivityRows
            rows={snapshot?.data.work ?? []}
            empty={snapshot ? 'No ongoing work shown in this sync.' : waiting}
          />
        </section>
      </div>
      <section className={shared.panel} aria-labelledby="harry-run-history">
        <div className={shared.panelHeading}>
          <History size={18} aria-hidden="true" />
          <h2 id="harry-run-history">Run history</h2>
          {snapshot && (
            <button
              type="button"
              className={styles.filter}
              aria-pressed={failuresOnly}
              onClick={() => setFailuresOnly(!failuresOnly)}
            >
              Failures only
            </button>
          )}
        </div>
        <ActivityRows
          rows={history}
          empty={
            snapshot
              ? failuresOnly
                ? 'No verified failed runs in this sync.'
                : 'No verified recent runs in this sync.'
              : waiting
          }
        />
      </section>
    </section>
  )
}
