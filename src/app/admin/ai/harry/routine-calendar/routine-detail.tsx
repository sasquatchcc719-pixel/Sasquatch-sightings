'use client'

import { useEffect, useRef, type ComponentProps } from 'react'
import { ArrowUpRight, CalendarDays, X } from 'lucide-react'
import {
  describeHarryCadence,
  getHarryTaskLinks,
  type CalendarRunWindow,
  type getLatestHarryRun,
  type HarryRoutine,
} from '@/lib/harry/routine-calendar'
import styles from './calendar.module.css'
import { VideoIdeaResults } from './video-idea-results'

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
  unknown: 'Reported check time',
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
  latestRun,
  at,
  projected,
  runWindow,
  ideaResults,
  onClose,
}: {
  routine: HarryRoutine
  latestRun: ReturnType<typeof getLatestHarryRun>
  at?: number
  projected?: true
  runWindow?: CalendarRunWindow
  ideaResults?: ComponentProps<typeof VideoIdeaResults>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { details } = routine
  const links = getHarryTaskLinks(routine)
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
        {routine.summary && (
          <p className={styles.routineSummary}>{routine.summary}</p>
        )}
        <dl className={styles.routineFacts}>
          <div>
            <dt>Status</dt>
            <dd>{statusLabels[routine.status]}</dd>
          </div>
          <div>
            <dt>Schedule</dt>
            <dd>
              {describeHarryCadence(routine) ?? triggerLabels[routine.timing]}
            </dd>
          </div>
          {at !== undefined && (
            <div>
              <dt>
                {projected ? 'Expected' : 'Calendar'}{' '}
                {routine.timing === 'condition' ? 'check' : 'run'}
                {runWindow ? ' window' : ''}
              </dt>
              <dd>
                {runWindow
                  ? dateTime.formatRange(at, runWindow.through)
                  : dateTime.format(at)}
                {runWindow &&
                  ` · ${runWindow.count} ${routine.timing === 'condition' ? 'checks' : 'runs'}`}
              </dd>
            </div>
          )}
          {!projected &&
            routine.nextRunAt &&
            Date.parse(routine.nextRunAt) !== at && (
              <div>
                <dt>
                  {routine.status === 'active'
                    ? 'Next recorded run'
                    : 'Recorded run time'}
                </dt>
                <dd>{dateTime.format(new Date(routine.nextRunAt))}</dd>
              </div>
            )}
        </dl>
        <div className={styles.routineSections}>
          {ideaResults && <VideoIdeaResults {...ideaResults} />}
          <section>
            <h3>What Harry checks</h3>
            {details ? (
              <ul>
                {details.checks.map((check, index) => (
                  <li key={index}>{check}</li>
                ))}
              </ul>
            ) : (
              <p>Saved task instructions haven’t synced to Sightings yet.</p>
            )}
          </section>
          {details?.notifies && (
            <section>
              <h3>When Harry alerts you</h3>
              <p>{details.notifies}</p>
            </section>
          )}
          {details?.limits && (
            <section>
              <h3>Limits</h3>
              <p>{details.limits}</p>
            </section>
          )}
          {!ideaResults && (
            <section>
              <h3>Latest activity</h3>
              {latestRun ? (
                <>
                  <p>
                    <strong>{outcomeLabels[latestRun.status]}</strong>
                    {' · '}
                    <time dateTime={latestRun.at}>
                      {dateTime.format(new Date(latestRun.at))}
                    </time>
                  </p>
                  {latestRun.status === 'unknown' ? (
                    <p>No verified outcome is available for this check.</p>
                  ) : (
                    latestRun.summary && <p>{latestRun.summary}</p>
                  )}
                </>
              ) : (
                <p>No run details have synced to Sightings yet.</p>
              )}
            </section>
          )}
        </div>
        <div className={styles.dialogLinks}>
          {links.instructions && (
            <a
              className={styles.dialogLink}
              href={links.instructions}
              target="_blank"
              rel="noreferrer"
            >
              Saved instructions in ChatGPT{' '}
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          )}
          {(links.task || latestRun?.url) && (
            <a
              className={styles.dialogLink}
              href={links.task ?? latestRun?.url}
              target="_blank"
              rel="noreferrer"
            >
              {links.instructions
                ? 'Run history in ChatGPT'
                : 'Open task in ChatGPT'}{' '}
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          )}
        </div>
      </article>
    </dialog>
  )
}
