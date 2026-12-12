'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Radio,
  RefreshCw,
} from 'lucide-react'
import {
  calendarWeek,
  groupRoutineRuns,
  shiftCalendarDay,
  type HarryRoutine,
  type HarryRoutineSnapshot,
} from '@/lib/harry/routine-calendar'
import styles from './calendar.module.css'

const dayFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  timeZone: 'UTC',
})
const dayNumber = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  timeZone: 'UTC',
})
const weekFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
const dateFormat = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  timeZone: 'UTC',
})
const runTime = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Denver',
})
const syncTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Denver',
})
const lastRunStatus = {
  completed: 'Completed',
  failed: 'Failed',
  running: 'Running',
  no_update: 'No update',
  unknown: 'Status unknown',
} as const
const syncInstruction =
  'Sync your complete saved Dot routine list to my private Sightings Routine Calendar using save_harry_routine_snapshot. Include all pages and paused routines. Use the actual collection time, stable IDs, confirmed run times, and verified run status. Send schedule metadata only. If the full inventory or the Sightings tool is unavailable, report what is missing without syncing a partial list. Show me the sync receipt.'
const calendarDate = (day: string) => new Date(`${day}T12:00:00Z`)

function scheduledTime(at: number, routine: HarryRoutine) {
  if (routine.timing === 'fixed') return runTime.format(at)
  return routine.timing === 'condition'
    ? `Check · ${runTime.format(at)}`
    : `Around ${runTime.format(at)}`
}

function routineState(routine: HarryRoutine) {
  if (routine.status === 'paused') return 'Paused'
  if (routine.status === 'finished') return 'Finished'
  if (routine.timing === 'event') return 'On trigger'
  return 'Time pending'
}

function RoutineTitle({
  routine,
  className,
}: {
  routine: HarryRoutine
  className?: string
}) {
  return routine.url ? (
    <a
      className={className}
      href={routine.url}
      target="_blank"
      rel="noreferrer"
    >
      <span>{routine.title}</span>
      <ArrowUpRight size={13} aria-hidden="true" />
    </a>
  ) : (
    <span className={className}>{routine.title}</span>
  )
}

function LastRun({ routine }: { routine: HarryRoutine }) {
  if (!routine.lastRun) return null
  return (
    <span className={styles.lastRun} data-state={routine.lastRun.status}>
      <i aria-hidden="true" /> {lastRunStatus[routine.lastRun.status]} ·{' '}
      {syncTime.format(new Date(routine.lastRun.at))}
    </span>
  )
}

export function RoutineCalendar({
  today,
  snapshot,
  loadFailed,
}: {
  today: string
  snapshot: HarryRoutineSnapshot | null
  loadFailed: boolean
}) {
  const router = useRouter()
  const [selectedDay, setSelectedDay] = useState<string>()
  const [copied, setCopied] = useState(false)
  const activeDay = selectedDay ?? today
  const week = calendarWeek(activeDay)
  const { byDay, withoutTime } = useMemo(
    () => groupRoutineRuns(snapshot?.routines ?? []),
    [snapshot],
  )
  const agenda = byDay.get(activeDay) ?? []

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') router.refresh()
    }
    const timer = window.setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [router])

  return (
    <section
      className={styles.calendar}
      aria-labelledby="routine-calendar-title"
    >
      <div className={styles.heading}>
        <div>
          <h1 id="routine-calendar-title">Routine Calendar</h1>
          <p>
            <Clock3 size={14} aria-hidden="true" /> Mountain Time
          </p>
        </div>
        <div className={styles.syncStatus}>
          <span className={styles.syncLight} data-live={Boolean(snapshot)} />
          <span>
            {snapshot ? (
              <>
                Last synced{' '}
                <time dateTime={snapshot.syncedAt}>
                  {syncTime.format(new Date(snapshot.syncedAt))}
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
            aria-label="Refresh schedule"
            title="Refresh schedule"
            onClick={() => router.refresh()}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={styles.weekboard}>
        <div className={styles.weekbar}>
          <h2 aria-live="polite">
            {weekFormat.formatRange(
              calendarDate(week[0]),
              calendarDate(week[6]),
            )}
          </h2>
          <div className={styles.controls} aria-label="Calendar navigation">
            <button
              type="button"
              className={styles.todayButton}
              onClick={() => setSelectedDay(undefined)}
            >
              Today
            </button>
            <div className={styles.arrows}>
              <button
                type="button"
                aria-label="Previous week"
                onClick={() => setSelectedDay(shiftCalendarDay(activeDay, -7))}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next week"
                onClick={() => setSelectedDay(shiftCalendarDay(activeDay, 7))}
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        <ol className={styles.week} aria-label="Week schedule">
          {week.map((day) => {
            const runs = byDay.get(day) ?? []
            const date = calendarDate(day)
            return (
              <li
                key={day}
                className={styles.day}
                data-selected={day === activeDay}
              >
                <button
                  type="button"
                  className={styles.dayButton}
                  aria-pressed={day === activeDay}
                  aria-current={day === today ? 'date' : undefined}
                  aria-label={`${dateFormat.format(date)}, ${runs.length} ${runs.length === 1 ? 'run' : 'runs'}`}
                  onClick={() => setSelectedDay(day)}
                >
                  <span className={styles.weekday}>
                    {dayFormat.format(date)}
                  </span>
                  <span className={styles.dayNumber}>
                    {dayNumber.format(date)}
                  </span>
                  {runs.length > 0 && (
                    <span className={styles.mobileDot} aria-hidden="true" />
                  )}
                </button>
                <ul className={styles.dayRuns}>
                  {runs.map(({ at, routine }) => (
                    <li
                      key={`${at}:${routine.id}`}
                      className={styles.runCard}
                      data-timing={routine.timing}
                    >
                      <time dateTime={new Date(at).toISOString()}>
                        {scheduledTime(at, routine)}
                      </time>
                      <RoutineTitle
                        routine={routine}
                        className={styles.runTitle}
                      />
                    </li>
                  ))}
                </ul>
              </li>
            )
          })}
        </ol>
      </div>

      {snapshot ? (
        <div className={styles.details}>
          <section className={styles.panel} aria-labelledby="harry-agenda">
            <div className={styles.panelHeading}>
              <CalendarDays size={18} aria-hidden="true" />
              <h2 id="harry-agenda">
                {activeDay === today
                  ? 'Today’s agenda'
                  : dateFormat.format(calendarDate(activeDay))}
              </h2>
              <span className={styles.count}>{agenda.length}</span>
            </div>
            {agenda.length ? (
              <ul className={styles.list}>
                {agenda.map(({ at, routine }) => (
                  <li key={`${at}:${routine.id}`} className={styles.agendaRow}>
                    <time dateTime={new Date(at).toISOString()}>
                      {scheduledTime(at, routine)}
                    </time>
                    <div>
                      <RoutineTitle
                        routine={routine}
                        className={styles.rowTitle}
                      />
                      <LastRun routine={routine} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>No confirmed runs for this day.</p>
            )}
          </section>
          <section
            className={styles.panel}
            aria-labelledby="harry-other-routines"
          >
            <div className={styles.panelHeading}>
              <Radio size={18} aria-hidden="true" />
              <h2 id="harry-other-routines">Watches &amp; other routines</h2>
              <span className={styles.count}>{withoutTime.length}</span>
            </div>
            {withoutTime.length ? (
              <ul className={styles.list}>
                {withoutTime.map((routine) => (
                  <li key={routine.id} className={styles.watchRow}>
                    <div>
                      <RoutineTitle
                        routine={routine}
                        className={styles.rowTitle}
                      />
                      {routine.cadence && <p>{routine.cadence}</p>}
                      <LastRun routine={routine} />
                    </div>
                    <span className={styles.watchState}>
                      {routineState(routine)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                No watches or unscheduled routines.
              </p>
            )}
          </section>
        </div>
      ) : (
        <div className={styles.setup}>
          <span className={styles.setupIcon}>
            <CalendarDays size={22} aria-hidden="true" />
          </span>
          <div>
            <h2>
              {loadFailed ? 'Schedule unavailable' : 'Connect Harry’s schedule'}
            </h2>
            <p>
              {loadFailed
                ? 'Refresh the calendar to try again.'
                : 'Send Harry the sync request in ChatGPT. His confirmed routines will appear here after the first sync.'}
            </p>
          </div>
          {loadFailed ? (
            <button type="button" onClick={() => router.refresh()}>
              Try again
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(syncInstruction)
                  setCopied(true)
                } catch {
                  setCopied(false)
                  window.prompt('Copy this request for Harry', syncInstruction)
                }
              }}
            >
              {copied ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <Copy size={16} aria-hidden="true" />
              )}
              {copied ? 'Request copied' : 'Copy sync request'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
