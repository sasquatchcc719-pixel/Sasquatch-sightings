'use client'

import { PendingRescheduleBadge } from './ops/pending-reschedule-badge'

import { useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import FleetDriverAssignments from './fleet-driver-assignments'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  MapPin,
  Navigation,
  Truck,
} from 'lucide-react'
import {
  FleetTracker,
  TrackerHistoryPoint,
  trackerStatus,
} from '@/lib/fleet-tracking'
import {
  dispatchDayBounds,
  driveIntervals,
  estimatedDriveTime,
  isDispatchDay,
  type DailyDispatch,
} from '@/lib/ops/daily-dispatch'
import { mountainDateKey } from '@/lib/ops/timesheet-pay'

const TrackerMap = dynamic(() => import('./fleet-tracker-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[55vh] items-center justify-center text-slate-400">
      Loading map…
    </div>
  ),
})
const NO_POINTS: TrackerHistoryPoint[] = []

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok)
    throw new Error(
      response.status === 401
        ? 'Sign in with an owner, admin, or dispatcher account.'
        : 'Unable to refresh this view. Try again shortly.',
    )
  return response.json()
}
function clock(value: string) {
  return new Date(value).toLocaleTimeString('en-US', {
    timeZone: 'America/Denver',
    hour: 'numeric',
    minute: '2-digit',
  })
}
function jobTime(value: string) {
  return new Date(`2000-01-01T${value}`).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function FleetTrackerDashboard({
  embedded = false,
  day: calendarDay,
  staffFilter = null,
}: {
  embedded?: boolean
  day?: string
  staffFilter?: string | null
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const [chosenDay, setChosenDay] = useState(
    () => calendarDay ?? mountainDateKey(new Date()),
  )
  const day = chosenDay
  const today = mountainDateKey(new Date(now))
  const isToday = day === today,
    future = day > today
  const bounds = dispatchDayBounds(day)
  const [selectedId, setSelectedId] = useState('')
  const [selectedJobId, setSelectedJobId] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [selectedDrive, setSelectedDrive] = useState<number | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const [verifyingJob, setVerifyingJob] = useState<string | null>(null)
  const [verificationError, setVerificationError] = useState<{
    jobId: string
    message: string
  } | null>(null)
  function changeDay(nextDay: string) {
    if (!isDispatchDay(nextDay)) return
    setChosenDay(nextDay)
    setShowHistory(false)
    setSelectedDrive(null)
    setSelectedJobId('')
  }
  function stepDay(offset: number) {
    const next = new Date(`${day}T12:00:00Z`)
    next.setUTCDate(next.getUTCDate() + offset)
    changeDay(next.toISOString().slice(0, 10))
  }
  const schedule = useQuery({
    queryKey: ['dispatch-day', day],
    queryFn: () =>
      fetchJson<DailyDispatch>(
        `/api/admin/fleet/daily-map?${new URLSearchParams({ date: day, routes: '1' })}`,
      ),
    enabled: !!bounds,
    refetchInterval: 60000,
  })
  async function verifyAddress(jobId: string) {
    setVerifyingJob(jobId)
    setVerificationError(null)
    try {
      const response = await fetch(
        '/api/admin/fleet/daily-map/verify-address',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId }),
        },
      )
      if (!response.ok)
        throw new Error(
          (await response.json()).error || 'Unable to verify the address.',
        )
      await schedule.refetch()
    } catch (error) {
      setVerificationError({
        jobId,
        message:
          error instanceof Error
            ? error.message
            : 'Unable to verify the address.',
      })
    } finally {
      setVerifyingJob(null)
    }
  }
  const jobs = useMemo(
    () =>
      (schedule.data?.jobs ?? []).filter(
        (job) =>
          !staffFilter ||
          job.staffId === staffFilter ||
          (!job.staffId && staffFilter === schedule.data?.defaultStaffId),
      ),
    [schedule.data, staffFilter],
  )
  const live = useQuery({
    queryKey: ['fleet-trackers'],
    queryFn: () =>
      fetchJson<{ trackers: FleetTracker[] }>('/api/admin/fleet/trackers'),
    enabled: !future,
    refetchInterval: isToday ? 2000 : false,
  })
  const trackers = live.data?.trackers ?? []
  const selected =
    trackers.find((tracker) => tracker.id === selectedId) ?? trackers[0]
  const withinArchive =
    day >= mountainDateKey(new Date(now - 29 * 86400000)) && !future
  const history = useQuery({
    queryKey: ['fleet-tracker-history', selected?.id, day],
    queryFn: () =>
      fetchJson<{ points: TrackerHistoryPoint[] }>(
        `/api/admin/fleet/trackers/${selected!.id}/history?${new URLSearchParams(bounds!)}`,
      ),
    enabled: showHistory && !!selected && !!bounds && withinArchive,
    refetchInterval: showHistory && isToday ? 15000 : false,
  })
  const archivePoints = history.data?.points ?? NO_POINTS
  const drives = useMemo(() => driveIntervals(archivePoints), [archivePoints])
  const mapPoints =
    showHistory && !future && withinArchive
      ? selectedDrive === null
        ? archivePoints
        : (drives[selectedDrive]?.points ?? NO_POINTS)
      : NO_POINTS
  const dateLabel = isDispatchDay(day)
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
        timeZone: 'UTC',
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    : day
  const unmapped = jobs.filter((job) => !job.location)
  const mapped = jobs.length - unmapped.length
  const selectedJob = jobs.find((job) => job.id === selectedJobId)
  const plannedDrives = useMemo(() => {
    const visible = new Set(jobs.map((job) => job.id))
    return (schedule.data?.plannedDrives ?? []).filter(
      (leg) =>
        (!leg.fromJobId || visible.has(leg.fromJobId)) &&
        (!leg.toJobId || visible.has(leg.toJobId)),
    )
  }, [jobs, schedule.data?.plannedDrives])
  const estimatedSeconds = plannedDrives.reduce(
    (sum, leg) =>
      sum + (leg.seconds === null ? 0 : Math.ceil(leg.seconds / 60) * 60),
    0,
  )

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!embedded && (
            <h2 className="text-xl font-semibold text-white">Live Dispatch</h2>
          )}
          <p className="font-medium text-slate-100">{dateLabel}</p>
          <p className="mt-1 text-xs text-slate-400">
            {isToday
              ? 'Today’s jobs and vehicle locations'
              : future
                ? 'Scheduled jobs · planning view'
                : 'Scheduled jobs · past day'}{' '}
            · Mountain Time
          </p>
        </div>
        <div
          role="group"
          aria-label="Dispatch day controls"
          className="flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            aria-label="Previous dispatch day"
            onClick={() => stepDay(-1)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-white/20 text-slate-200 hover:bg-white/10"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          </button>
          <input
            aria-label="Dispatch date"
            type="date"
            value={day}
            onClick={(event) => event.currentTarget.showPicker?.()}
            onChange={(event) => changeDay(event.target.value)}
            className="min-h-11 min-w-0 rounded-lg border border-white/20 bg-slate-900 px-3 text-sm text-white [color-scheme:dark]"
          />
          <button
            type="button"
            aria-label="Next dispatch day"
            onClick={() => stepDay(1)}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-white/20 text-slate-200 hover:bg-white/10"
          >
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => changeDay(today)}
            className="min-h-11 rounded-lg border border-white/20 px-3 text-sm text-slate-200 hover:bg-white/10"
          >
            Today
          </button>
          {!embedded && (
            <Link
              href={`/admin/operations?date=${day}&view=day`}
              className="rounded-lg border border-white/15 px-3 py-3 text-sm"
            >
              Calendar
            </Link>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-sky-200">
          {jobs.length} {jobs.length === 1 ? 'job' : 'jobs'} · {mapped} mapped
        </span>
        {isToday && (
          <span className="self-center text-xs text-slate-400">
            Vehicle positions refresh every 2 seconds
          </span>
        )}
        {staffFilter && (
          <span className="self-center text-xs text-slate-400">
            Calendar technician filter applied
          </span>
        )}
      </div>
      {schedule.error && (
        <p
          role="alert"
          className="rounded-xl bg-red-950/50 p-3 text-sm text-red-200"
        >
          {schedule.error.message}
        </p>
      )}
      {isToday && live.error && (
        <p
          role="alert"
          className="rounded-xl bg-red-950/50 p-3 text-sm text-red-200"
        >
          Vehicle positions could not refresh; displayed locations may be old.
        </p>
      )}
      {isToday && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {trackers.map((tracker) => (
            <button
              key={tracker.id}
              onClick={() => {
                setSelectedId(tracker.id)
                setFocusRequest((value) => value + 1)
              }}
              aria-pressed={tracker.id === selected?.id}
              className="min-h-11 shrink-0 rounded-xl border border-white/15 bg-slate-950/50 px-3 py-2 text-left text-sm text-white"
            >
              <Truck className="mr-2 inline h-4 w-4 text-emerald-400" />
              {tracker.name}
              <span className="ml-3 text-xs text-slate-400">
                {trackerStatus(tracker, now)}
              </span>
            </button>
          ))}
        </div>
      )}
      {isToday && trackers.length > 0 && (
        <FleetDriverAssignments trackers={trackers} />
      )}
      {unmapped.length > 0 && (
        <div
          role="status"
          aria-label="Incomplete map"
          className="rounded-xl border border-amber-300/30 bg-amber-950/30 p-4 text-sm text-amber-100"
        >
          <p className="font-semibold">Incomplete map</p>
          <p className="mt-1">
            {unmapped.length} scheduled{' '}
            {unmapped.length === 1 ? 'stop needs' : 'stops need'} verified
            locations.
          </p>
          <p className="mt-1 text-amber-200/80">
            The planned route is incomplete. Legs touching these stops cannot be
            shown yet.
          </p>
          <ul className="mt-2 list-inside list-disc space-y-1">
            {unmapped.map((job) => (
              <li key={job.id}>
                <Link
                  href={job.href}
                  className="font-medium underline underline-offset-2"
                >
                  {job.name}
                </Link>
                {job.address && (
                  <span className="text-amber-200/80"> · {job.address}</span>
                )}
                {job.address && (
                  <button
                    type="button"
                    disabled={verifyingJob !== null}
                    onClick={() => void verifyAddress(job.id)}
                    className="ml-2 rounded-md border border-amber-300/40 px-2.5 py-1.5 text-xs font-semibold hover:bg-amber-300/15 disabled:opacity-50"
                  >
                    {verifyingJob === job.id ? 'Checking…' : 'Verify address'}
                  </button>
                )}
                {verificationError?.jobId === job.id && (
                  <p className="mt-1 text-amber-100">
                    {verificationError.message}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border border-white/15 bg-slate-950">
        <TrackerMap
          key={day}
          now={now}
          historyKey={`${day}:${showHistory}:${selected?.id}:${selectedDrive}`}
          trackers={isToday ? trackers : []}
          selectedId={selected?.id ?? ''}
          points={mapPoints}
          focusRequest={focusRequest}
          onSelect={setSelectedId}
          jobs={jobs}
          selectedJobId={selectedJobId}
          onSelectJob={setSelectedJobId}
          plannedDrives={plannedDrives}
        />
      </div>
      <div
        role="group"
        aria-label="Route legend"
        className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-white/15 bg-slate-950/50 px-4 py-3 text-sm"
      >
        <span className="inline-flex items-center gap-2 text-sky-200">
          <span
            aria-hidden="true"
            className="w-8 border-t-[3px] border-dashed border-[#38bdf8]"
          />
          Planned · dashed blue
        </span>
        <span className="inline-flex items-center gap-2 text-emerald-200">
          <span
            aria-hidden="true"
            className="w-8 border-t-[3px] border-solid border-[#34d399]"
          />
          Actual GPS · solid green
        </span>
        <span className="text-xs text-slate-400">
          {showHistory
            ? 'Driving history open'
            : 'Open Driving history to show actual travel'}
        </span>
      </div>
      <p className="text-xs text-slate-400">
        Numbered pins are scheduled jobs; B marks the saved vehicle base.{' '}
        {isToday
          ? 'Round markers are vehicles; offline markers show their last reported location.'
          : 'Current vehicle locations are hidden on this date.'}{' '}
        Planned routes show the scheduled job order and estimated drive times.
        Actual GPS trails appear only when you open Driving history.
      </p>
      <section
        aria-label="Planned driving"
        className="overflow-hidden rounded-xl border border-sky-400/25 bg-sky-950/20"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 p-4">
          <div>
            <h3 className="font-semibold text-white">
              Planned driving · base to base
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Base → scheduled jobs → base for each technician. Road estimates
              exclude traffic and unscheduled stops; these are not recorded
              driving times.
            </p>
          </div>
          {plannedDrives.length > 0 && (
            <div className="text-right">
              <p className="text-xs text-sky-200">
                {plannedDrives.some((leg) => leg.seconds === null)
                  ? 'Available legs only'
                  : 'Total estimated driving'}
              </p>
              <p className="font-mono text-lg font-semibold text-sky-100">
                {plannedDrives.every((leg) => leg.seconds === null)
                  ? 'Unavailable'
                  : estimatedDriveTime(estimatedSeconds)}
              </p>
            </div>
          )}
        </div>
        {schedule.isPending ? (
          <p className="p-4 text-sm text-slate-400">
            Calculating the day’s route…
          </p>
        ) : schedule.error ? (
          <p className="p-4 text-sm text-amber-200">
            Driving estimates could not refresh with the schedule.
          </p>
        ) : plannedDrives.length === 0 ? (
          <p className="p-4 text-sm text-slate-400">
            A job assigned to a technician is needed. Unassigned stops need a
            technician before routing.
          </p>
        ) : (
          <ol className="divide-y divide-white/10">
            {plannedDrives.map((leg) => {
              const fromIndex = jobs.findIndex(
                (job) => job.id === leg.fromJobId,
              )
              const toIndex = jobs.findIndex((job) => job.id === leg.toJobId)
              const from = jobs[fromIndex],
                to = jobs[toIndex]
              return (
                <li
                  key={`${leg.staffId}:${leg.fromJobId}:${leg.toJobId}`}
                  className="flex flex-wrap items-center justify-between gap-3 p-4"
                >
                  <div>
                    <p className="text-sm font-medium text-white">
                      {from ? fromIndex + 1 : 'Base'} →{' '}
                      {to ? toIndex + 1 : 'Base'} · {from?.name ?? 'Base'} →{' '}
                      {to?.name ?? 'Base'}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      {(from ?? to).staffName} ·{' '}
                      {from
                        ? `after ${jobTime(from.end)}`
                        : `to first job at ${jobTime(to.start)}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!to?.location}
                    onClick={() => to && setSelectedJobId(to.id)}
                    className="min-h-11 rounded-lg border border-sky-300/25 px-3 py-2 text-sm text-sky-100 disabled:cursor-default"
                    aria-label={`${to ? `Locate job ${toIndex + 1}: ${to.name}` : 'Return to base'} · ${leg.seconds === null ? leg.error : `${estimatedDriveTime(leg.seconds)} estimated`}`}
                  >
                    {leg.seconds === null
                      ? leg.error
                      : `${estimatedDriveTime(leg.seconds)} estimated · ${((leg.meters ?? 0) / 1609.344).toFixed(1)} mi`}
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </section>
      <section aria-label="Jobs for selected day" className="space-y-2">
        {schedule.isPending && (
          <p className="p-3 text-sm text-slate-400">Loading this day’s jobs…</p>
        )}
        {!schedule.isPending && !schedule.error && !jobs.length && (
          <p className="rounded-xl border border-white/10 p-4 text-sm text-slate-300">
            No scheduled jobs for this day.
          </p>
        )}
        {jobs.map((job, index) => (
          <div
            key={job.id}
            className={`rounded-xl border p-3 ${selectedJob?.id === job.id ? 'border-cyan-300/60 bg-sky-950/40' : 'border-white/10 bg-slate-950/40'}`}
          >
            <div className="flex items-start justify-between gap-3">
              <Link
                href={job.href}
                className="min-h-11 min-w-0 flex-1 text-sm text-white"
              >
                <span className="mr-2 font-semibold text-sky-300">
                  {index + 1}
                </span>
                <span className="font-medium">{job.name}</span>
                {job.confirmBeforeDispatch && (
                  <span className="mt-1 block">
                    <PendingRescheduleBadge />
                  </span>
                )}
                <span className="mt-1 block text-xs text-slate-300">
                  {jobTime(job.start)} – {jobTime(job.end)} · {job.staffName}
                </span>
              </Link>
              {job.location && (
                <button
                  aria-label={`Locate ${job.name}`}
                  onClick={() => setSelectedJobId(job.id)}
                  className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-white/15 text-sky-300"
                >
                  <MapPin className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="text-xs leading-5 text-slate-400">
              {job.address || 'No service address saved'}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              {job.status.replaceAll('_', ' ')}
              {!job.location && (
                <span className="ml-2 text-amber-300">
                  Location needs verification · no pin placed
                </span>
              )}
            </p>
          </div>
        ))}
      </section>
      <details
        open={showHistory}
        onToggle={(event) => {
          setShowHistory(event.currentTarget.open)
          if (!event.currentTarget.open) setSelectedDrive(null)
        }}
        className="rounded-xl border border-white/15 bg-slate-950/40 p-4"
      >
        <summary className="min-h-11 cursor-pointer text-sm font-semibold text-slate-200">
          Driving history · {day}
        </summary>
        {showHistory && (
          <div className="mt-2 space-y-3">
            <p className="text-xs leading-5 text-slate-400">
              GPS history is retained for 30 days. Motion intervals show
              observed driving times, not verified job arrivals. Signal gaps
              remain disconnected.
            </p>
            {future ? (
              <p className="text-sm text-slate-300">
                Driving history is available after travel is recorded.
              </p>
            ) : !withinArchive ? (
              <p className="text-sm text-slate-300">
                This day is outside the 30-day GPS archive.
              </p>
            ) : (
              <>
                <label className="block text-sm text-slate-300">
                  Vehicle
                  <select
                    aria-label="History vehicle"
                    value={selected?.id ?? ''}
                    onChange={(event) => {
                      setSelectedId(event.target.value)
                      setSelectedDrive(null)
                    }}
                    className="mt-1 block min-h-11 w-full rounded-lg border border-white/20 bg-slate-900 px-3 text-white"
                  >
                    {trackers.map((tracker) => (
                      <option key={tracker.id} value={tracker.id}>
                        {tracker.name}
                      </option>
                    ))}
                  </select>
                </label>
                {history.error ? (
                  <p role="alert" className="text-sm text-amber-200">
                    History could not load. Try again shortly.
                  </p>
                ) : history.isPending && selected ? (
                  <p className="text-sm text-slate-400">
                    Loading recorded travel…
                  </p>
                ) : (
                  <p className="text-xs text-slate-400">
                    {archivePoints.length
                      ? `${archivePoints.length.toLocaleString()} recorded GPS samples · ${drives.length} motion interval${drives.length === 1 ? '' : 's'}`
                      : 'No recorded travel for this vehicle on this day.'}
                  </p>
                )}
                {drives.length > 0 && (
                  <button
                    onClick={() => setSelectedDrive(null)}
                    className="min-h-11 rounded-lg border border-white/15 px-3 text-sm text-white"
                  >
                    Show full day’s recorded travel
                  </button>
                )}
                {drives.map((drive, index) => (
                  <button
                    key={drive.start}
                    aria-pressed={selectedDrive === index}
                    onClick={() => setSelectedDrive(index)}
                    className="flex min-h-11 w-full items-center justify-between rounded-lg border border-white/15 px-3 py-2 text-sm text-white"
                  >
                    <span>
                      <Navigation className="mr-2 inline h-4 w-4 text-emerald-400" />
                      {clock(drive.start)} – {clock(drive.end)}
                    </span>
                    <span className="text-xs text-slate-400">
                      {Math.round(
                        (Date.parse(drive.end) - Date.parse(drive.start)) /
                          60000,
                      )}{' '}
                      min observed
                    </span>
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </details>
    </div>
  )
}
