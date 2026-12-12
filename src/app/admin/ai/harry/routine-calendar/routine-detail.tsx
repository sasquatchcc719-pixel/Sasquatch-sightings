'use client'

import { useEffect, useRef } from 'react'
import { ArrowUpRight, CalendarDays, X } from 'lucide-react'
import type { HarryRoutine } from '@/lib/harry/routine-calendar'
import styles from './calendar.module.css'

const statusLabels = {
  active: 'Active',
  paused: 'Paused',
  finished: 'Finished',
}
const triggerLabels = {
  fixed: 'Fixed time',
  flexible: 'Flexible schedule',
  condition: 'Scheduled check',
  event: 'On trigger',
}
const outcomeLabels = {
  completed: 'Completed',
  failed: 'Failed',
  running: 'Running',
  no_update: 'No update',
  unknown: 'Status unknown',
}
const dateTime = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Denver',
  timeZoneName: 'short',
})

export function RoutineDetail({
  routine,
  at,
  onClose,
}: {
  routine: HarryRoutine
  at?: number
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="harry-routine-detail"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
    >
      <article>
        <header className={styles.dialogHeader}>
          <CalendarDays size={21} aria-hidden="true" />
          <h2 id="harry-routine-detail">{routine.title}</h2>
          <button
            type="button"
            aria-label="Close task details"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <p className={styles.routineSummary}>
          {routine.summary ??
            'Harry hasn’t synced a description for this task yet.'}
        </p>
        <dl className={styles.routineFacts}>
          <div>
            <dt>Status</dt>
            <dd>{statusLabels[routine.status]}</dd>
          </div>
          <div>
            <dt>Schedule</dt>
            <dd>{routine.cadence ?? triggerLabels[routine.timing]}</dd>
          </div>
          {at !== undefined && (
            <div>
              <dt>
                {routine.timing === 'fixed' ? 'Calendar run' : 'Calendar check'}
              </dt>
              <dd>{dateTime.format(at)}</dd>
            </div>
          )}
          {routine.nextRunAt && Date.parse(routine.nextRunAt) !== at && (
            <div>
              <dt>
                {routine.status === 'active'
                  ? 'Next recorded run'
                  : 'Recorded run time'}
              </dt>
              <dd>{dateTime.format(new Date(routine.nextRunAt))}</dd>
            </div>
          )}
          {routine.lastRun && (
            <div>
              <dt>Last run</dt>
              <dd>
                {outcomeLabels[routine.lastRun.status]} ·{' '}
                {dateTime.format(new Date(routine.lastRun.at))}
              </dd>
            </div>
          )}
        </dl>
        {routine.url && (
          <a
            className={styles.dialogLink}
            href={routine.url}
            target="_blank"
            rel="noreferrer"
          >
            Open task in ChatGPT <ArrowUpRight size={15} aria-hidden="true" />
          </a>
        )}
      </article>
    </dialog>
  )
}
