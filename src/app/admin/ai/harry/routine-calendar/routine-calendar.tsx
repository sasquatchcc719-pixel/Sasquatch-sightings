'use client'

import {
  startTransition,
  useEffect,
  useMemo,
  useOptimistic,
  useState,
} from 'react'
import { useRouter } from 'next/navigation'
import {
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
  getLatestHarryRun,
  groupRoutineRuns,
  harryCalendarPath,
  shiftCalendarDay,
  type CalendarRunWindow,
  type HarryRoutine,
  type HarryRoutineSnapshot,
} from '@/lib/harry/routine-calendar'
import type { HarryActivity } from '@/lib/harry/activity'
import {
  harryVideoIdeaRoutineTitle,
  type HarryVideoIdeaReport,
} from '@/lib/harry/video-idea-report'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import styles from './calendar.module.css'
import { RoutineDetail } from './routine-detail'
import { HarryChatLink } from './harry-chat-link'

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
  'Sync your saved Dot routines to my private Sightings Routine Calendar using save_harry_routine_snapshot. Include every available page, active and paused. Send the actual collection time, stable IDs, confirmed times and recorded statuses. From my saved task instructions, summarize what each task checks, when it reports and any important limits in details. Link verified run outcomes to the routine ID in the Activity sync. Omit fields you cannot verify, full prompts and full run contents. If records are missing, send verified routines with complete=false and a coverageNote. Show me the receipt.'
const calendarDate = (day: string) => new Date(`${day}T12:00:00Z`)

function scheduledTime(
  at: number,
  routine: HarryRoutine,
  projected?: true,
  reported?: true,
  runWindow?: CalendarRunWindow,
) {
  if (reported) return `Ideas report · ${runTime.format(at)}`
  if (runWindow)
    return `Expected · ${runTime.formatRange(at, runWindow.through)}`
  if (projected) {
    const label = routine.timing === 'condition' ? 'Expected check' : 'Expected'
    return `${label} · ${runTime.format(at)}`
  }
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
  selectedDay,
  ownerId,
  snapshot,
  loadFailed,
  runs,
  ideaReports,
}: {
  today: string
  selectedDay: string
  ownerId: string
  snapshot: HarryRoutineSnapshot | null
  loadFailed: boolean
  runs: HarryActivity['runs']
  ideaReports: HarryVideoIdeaReport[] | null
}) {
  const router = useRouter()
  const [activeDay, showDay] = useOptimistic(selectedDay)
  const [copied, setCopied] = useState(false)
  const [detail, setDetail] = useState<{
    id: string
    at?: number
    projected?: true
    runWindow?: CalendarRunWindow
  } | null>(null)
  const week = useMemo(() => calendarWeek(activeDay), [activeDay])
  const reportsLoading = week[0] !== calendarWeek(selectedDay)[0]
  const { byDay, withoutTime } = useMemo(
    () =>
      groupRoutineRuns(
        snapshot?.routines ?? [],
        week.filter((day) => day >= today),
        reportsLoading ? [] : (ideaReports ?? []),
      ),
    [ideaReports, reportsLoading, snapshot, today, week],
  )
  const agenda = byDay.get(activeDay) ?? []
  const detailedRoutine =
    detail && snapshot?.routines.find(({ id }) => id === detail.id)
  const detailDay =
    detail?.at === undefined ? undefined : mountainDateKey(new Date(detail.at))
  const ideaReport = ideaReports?.find(
    ({ day, routineId }) => day === detailDay && routineId === detail?.id,
  )
  const showIdeaResults = Boolean(
    detailDay &&
    (ideaReport || detailedRoutine?.title === harryVideoIdeaRoutineTitle),
  )

  function selectDay(day: string) {
    if (day === activeDay) return
    startTransition(() => {
      showDay(day)
      const href =
        day === today ? harryCalendarPath : `${harryCalendarPath}?day=${day}`
      router.replace(href, { scroll: false })
    })
  }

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
        <div className={styles.headingActions}>
          <HarryChatLink ownerId={ownerId} />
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
      </div>

      {snapshot?.coverageNote && (
        <p className={styles.coverage}>
          <strong>Partial sync.</strong> {snapshot.coverageNote}
        </p>
      )}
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
              onClick={() => selectDay(today)}
            >
              Today
            </button>
            <div className={styles.arrows}>
              <button
                type="button"
                aria-label="Previous week"
                onClick={() => selectDay(shiftCalendarDay(activeDay, -7))}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Next week"
                onClick={() => selectDay(shiftCalendarDay(activeDay, 7))}
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
        <ol className={styles.week} aria-label="Week schedule" tabIndex={0}>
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
                  onClick={() => selectDay(day)}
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
                  {runs.map(
                    ({
                      at,
                      routine,
                      projected,
                      reported,
                      window: runWindow,
                    }) => (
                      <li
                        key={`${at}:${routine.id}`}
                        className={styles.runCard}
                        data-timing={routine.timing}
                      >
                        <button
                          className={styles.runButton}
                          type="button"
                          onClick={() =>
                            setDetail({
                              id: routine.id,
                              at,
                              projected,
                              runWindow,
                            })
                          }
                        >
                          <time dateTime={new Date(at).toISOString()}>
                            {scheduledTime(
                              at,
                              routine,
                              projected,
                              reported,
                              runWindow,
                            )}
                          </time>
                          <span className={styles.runTitle}>
                            {routine.title}
                          </span>
                        </button>
                      </li>
                    ),
                  )}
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
                {agenda.map(
                  ({ at, routine, projected, reported, window: runWindow }) => (
                    <li
                      key={`${at}:${routine.id}`}
                      className={styles.agendaRow}
                    >
                      <time dateTime={new Date(at).toISOString()}>
                        {scheduledTime(
                          at,
                          routine,
                          projected,
                          reported,
                          runWindow,
                        )}
                      </time>
                      <div>
                        <button
                          className={styles.rowTitle}
                          type="button"
                          onClick={() =>
                            setDetail({
                              id: routine.id,
                              at,
                              projected,
                              runWindow,
                            })
                          }
                        >
                          {routine.title}
                        </button>
                        <LastRun routine={routine} />
                      </div>
                    </li>
                  ),
                )}
              </ul>
            ) : (
              <p className={styles.empty}>
                No runs or checks shown for this day.
              </p>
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
                      <button
                        className={styles.rowTitle}
                        type="button"
                        onClick={() => setDetail({ id: routine.id })}
                      >
                        {routine.title}
                      </button>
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
      {detail && detailedRoutine && (
        <RoutineDetail
          routine={detailedRoutine}
          latestRun={getLatestHarryRun(detailedRoutine, runs)}
          at={ideaReport ? Date.parse(ideaReport.scheduledFor) : detail.at}
          projected={ideaReport ? undefined : detail.projected}
          runWindow={detail.runWindow}
          ideaResults={
            showIdeaResults && detailDay
              ? {
                  day: detailDay,
                  report: ideaReport,
                  loading: reportsLoading,
                  loadFailed: ideaReports === null,
                }
              : undefined
          }
          onClose={() => setDetail(null)}
        />
      )}
    </section>
  )
}
