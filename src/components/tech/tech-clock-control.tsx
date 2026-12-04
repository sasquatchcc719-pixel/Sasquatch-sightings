'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Clock, Coffee, Loader2, LogIn, LogOut, RotateCcw } from 'lucide-react'
import type { TruckWeather } from '@/lib/tech/truck-weather'

type ClockEntry = {
  id: string
  startedAt: string
  endedAt: string
  breakMinutes: number
  payableMinutes: number
  clockState: 'active' | 'on_break' | 'complete'
}

type RecentClockOut = {
  id: string
  startedAt: string
  endedAt: string
  payableMinutes: number
  canUndoUntil: string
  clockInAllowedAt: string
}

type ClockStatus = {
  entry: ClockEntry | null
  recentClockOut: RecentClockOut | null
}

type ConfirmAction = 'clock_out' | 'start_break' | 'end_break'

type MeterAsset = {
  id: string
  name: string
  meter_type: 'miles' | 'hours' | 'none'
  current_meter: number | null
}

const REQUEST_TIMEOUT_MS = 15_000
const STATUS_POLL_MS = 60_000
// The confirm button stays disarmed briefly so a double-tap on a clock action
// cannot land on its confirmation button in the same spot.
const CONFIRM_ARM_DELAY_MS = 1_200

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${m}:${String(s).padStart(2, '0')}`
}

function formatHoursMinutes(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  if (h === 0) return `${m} min`
  if (m === 0) return `${h} hr`
  return `${h} hr ${m} min`
}

function formatClockTime(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

async function fetchWithTimeout(input: RequestInfo, init?: RequestInit) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

export function TechClockControl() {
  const [entry, setEntry] = useState<ClockEntry | null>(null)
  const [recentClockOut, setRecentClockOut] = useState<RecentClockOut | null>(
    null,
  )
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [loading, setLoading] = useState<string | null>('status')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [confirmArmed, setConfirmArmed] = useState(false)
  const [truckWeather, setTruckWeather] = useState<TruckWeather | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)

  const [assignedVehicle, setAssignedVehicle] = useState<{
    id: string
    name: string
  } | null>(null)
  const [meterVehicle, setMeterVehicle] = useState<{
    id: string
    name: string
  } | null>(null)
  const [meterAssets, setMeterAssets] = useState<MeterAsset[] | null>(null)
  const [meterValues, setMeterValues] = useState<Record<string, string>>({})
  const [meterSaving, setMeterSaving] = useState(false)
  const [meterError, setMeterError] = useState<string | null>(null)

  const busyRef = useRef(false)

  const loadTruckWeather = useCallback(async () => {
    setWeatherLoading(true)
    setTruckWeather(null)
    try {
      const res = await fetchWithTimeout('/api/tech/truck-weather', {
        cache: 'no-store',
      })
      if (!res.ok) throw new Error('Forecast unavailable')
      const weather: TruckWeather = await res.json()
      if (typeof weather.lowF !== 'number' || !Number.isFinite(weather.lowF)) {
        throw new Error('Forecast unavailable')
      }
      setTruckWeather(weather)
    } catch {
      setTruckWeather({
        lowF: null,
        cold: false,
        forecastUpdatedAt: null,
        currentF: null,
        observedAt: null,
        stationName: null,
      })
    } finally {
      setWeatherLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!entry && recentClockOut?.id) void loadTruckWeather()
  }, [entry, recentClockOut?.id, loadTruckWeather])

  const applyStatus = useCallback((status: Partial<ClockStatus>) => {
    const nextEntry = status.entry ?? null
    setEntry(
      nextEntry && nextEntry.clockState !== 'complete' ? nextEntry : null,
    )
    setRecentClockOut(status.recentClockOut ?? null)
  }, [])

  const loadMeterAssets = useCallback(async (showPrompt = true) => {
    try {
      const res = await fetchWithTimeout('/api/field/fleet?scope=assigned', {
        cache: 'no-store',
      })
      if (!res.ok) throw new Error('Vehicle unavailable')
      const payload = await res.json()
      setAssignedVehicle(payload.vehicle ?? null)
      const assets = ((payload.assets ?? []) as MeterAsset[]).filter(
        (a) => a.meter_type !== 'none',
      )
      if (showPrompt) {
        setMeterVehicle(payload.vehicle ?? null)
        setMeterAssets(assets.length ? assets : null)
        setMeterValues({})
        setMeterError(null)
      }
    } catch {
      setAssignedVehicle(null)
      if (showPrompt) setMeterAssets(null)
    }
  }, [])

  const loadStatus = useCallback(
    async (options?: { quiet?: boolean }) => {
      try {
        const res = await fetchWithTimeout('/api/tech/time-clock', {
          cache: 'no-store',
        })
        const payload = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(payload.error || 'Unable to load clock')
        applyStatus(payload)
        void loadMeterAssets(false)
        if (!options?.quiet) setError(null)
      } catch (loadError) {
        if (options?.quiet) return
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Unable to load clock',
        )
      } finally {
        setLoading((current) => (current === 'status' ? null : current))
      }
    },
    [applyStatus, loadMeterAssets],
  )

  // Initial load, then keep the phone honest: re-check whenever the tab comes
  // back to the foreground and on a slow poll. A page iOS has kept alive since
  // yesterday must never show yesterday's clock state.
  useEffect(() => {
    void loadStatus()

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !busyRef.current) {
        void loadStatus({ quiet: true })
      }
    }
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !busyRef.current) {
        void loadStatus({ quiet: true })
      }
    }, STATUS_POLL_MS)

    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    window.addEventListener('pageshow', onVisible)
    return () => {
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener('pageshow', onVisible)
    }
  }, [loadStatus])

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!confirmAction) {
      setConfirmArmed(false)
      return
    }
    const timer = window.setTimeout(
      () => setConfirmArmed(true),
      CONFIRM_ARM_DELAY_MS,
    )
    return () => window.clearTimeout(timer)
  }, [confirmAction])

  const elapsedMs = useMemo(() => {
    if (!entry) return 0
    return nowMs - new Date(entry.startedAt).getTime()
  }, [entry, nowMs])

  const undoAvailable =
    !entry &&
    recentClockOut !== null &&
    nowMs < new Date(recentClockOut.canUndoUntil).getTime()
  const clockInBlocked =
    !entry &&
    recentClockOut !== null &&
    nowMs < new Date(recentClockOut.clockInAllowedAt).getTime()

  async function submitMeters() {
    if (!meterAssets) return
    setMeterSaving(true)
    setMeterError(null)
    try {
      const entries = meterAssets
        .map((a) => ({ asset: a, value: meterValues[a.id]?.trim() }))
        .filter((e) => e.value)
      for (const e of entries) {
        const res = await fetch('/api/field/fleet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            context: 'clock_in',
            vehicleTrackerId: meterVehicle?.id,
            assetId: e.asset.id,
            reading: Number(e.value),
          }),
        })
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}))
          throw new Error(payload.error || `Couldn't save ${e.asset.name}`)
        }
      }
      setMeterAssets(null)
    } catch (err) {
      setMeterError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setMeterSaving(false)
    }
  }

  async function runAction(action: string) {
    if (busyRef.current) return
    busyRef.current = true
    setLoading(action)
    setError(null)
    setNotice(null)
    try {
      const res = await fetchWithTimeout('/api/tech/time-clock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          clientSentAt: new Date().toISOString(),
        }),
      })
      const payload = await res.json().catch(() => ({}))

      if (!res.ok) {
        // The server sends its real state back with every rejection. Show
        // that, not what the phone assumed — "Already clocked in" means the
        // earlier tap DID go through.
        if (payload && ('entry' in payload || 'recentClockOut' in payload)) {
          applyStatus(payload)
          setNotice(payload.error || 'Your clock status was refreshed.')
          return
        }
        throw new Error(payload.error || 'Unable to update clock')
      }

      applyStatus(payload)
      if (action === 'clock_out' && payload.recentClockOut) {
        setNotice(
          `Clocked out at ${formatClockTime(payload.recentClockOut.endedAt)}. Tapped by mistake? Use Undo.`,
        )
      }
      if (action === 'undo_clock_out') {
        setNotice('Back on the clock. Your shift kept its original start time.')
      }
      if (action === 'clock_in') {
        void loadMeterAssets()
      }
    } catch (actionError) {
      const aborted =
        actionError instanceof DOMException && actionError.name === 'AbortError'
      setError(
        aborted
          ? 'No response from the server. Check your signal — your real status is shown below once it reconnects.'
          : actionError instanceof Error
            ? actionError.message
            : 'Unable to update clock',
      )
      // The request may have landed even though the reply never arrived.
      // Reload so the buttons reflect the truth instead of the last guess.
      await loadStatus({ quiet: true })
    } finally {
      busyRef.current = false
      setLoading(null)
      setConfirmAction(null)
    }
  }

  function openConfirmation(action: ConfirmAction) {
    setConfirmArmed(false)
    setConfirmAction(action)
    if (action === 'clock_out') void loadTruckWeather()
  }

  function closeConfirmation() {
    setConfirmArmed(false)
    setConfirmAction(null)
  }

  const isClocked = Boolean(entry)
  const isOnBreak = entry?.clockState === 'on_break'
  const isLoadingStatus = loading === 'status'

  const weatherReminder = (
    <div
      role="status"
      className={`rounded-xl border p-3 text-sm ${
        truckWeather?.cold || truckWeather?.lowF === null
          ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
          : 'border-white/10 bg-white/5 text-slate-200'
      }`}
    >
      {weatherLoading ? (
        <p>Checking overnight weather in Palmer Lake…</p>
      ) : truckWeather?.lowF != null ? (
        <>
          <p className="font-semibold">
            Palmer Lake overnight low: {Math.round(truckWeather.lowF)}°F
          </p>
          {truckWeather.cold ? (
            <>
              <p className="mt-1 font-semibold">
                Protect the truck before you leave
              </p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li>Put a heater in the truck.</li>
                <li>Close and latch the back door.</li>
              </ul>
            </>
          ) : (
            <p className="mt-1">
              Close and latch the truck’s back door before you leave.
            </p>
          )}
          <p className="mt-2 text-xs opacity-70">
            National Weather Service · Updated{' '}
            {formatClockTime(truckWeather.forecastUpdatedAt!)} MT
          </p>
        </>
      ) : (
        <p>
          Overnight forecast unavailable. Check Palmer Lake’s overnight low; at
          33°F or colder, put a heater in the truck. Close and latch the back
          door before you leave.
        </p>
      )}
    </div>
  )

  return (
    <div className="fixed right-0 bottom-0 left-0 z-[220] border-t border-white/10 bg-slate-950/95 px-4 py-3">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-500/15">
            <Clock className="h-5 w-5 text-emerald-300" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-widest text-slate-500 uppercase">
              {isOnBreak
                ? 'On Break'
                : isClocked
                  ? 'Clocked In'
                  : undoAvailable
                    ? 'Clocked Out'
                    : 'Time Clock'}
            </p>
            {assignedVehicle && (
              <p className="truncate text-xs text-emerald-300">
                Vehicle: {assignedVehicle.name}
              </p>
            )}
            <p className="font-mono text-sm font-semibold text-white">
              {isLoadingStatus
                ? 'Loading...'
                : isClocked
                  ? formatElapsed(elapsedMs)
                  : undoAvailable && recentClockOut
                    ? `Out at ${formatClockTime(recentClockOut.endedAt)}`
                    : 'Not clocked in'}
            </p>
          </div>
        </div>

        {isClocked ? (
          <button
            type="button"
            disabled={loading !== null}
            onClick={() =>
              openConfirmation(isOnBreak ? 'end_break' : 'start_break')
            }
            className={`flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-60 ${
              isOnBreak
                ? 'bg-amber-600 text-white'
                : 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-400/40'
            }`}
          >
            <Coffee className="h-4 w-4" />
            {loading === 'start_break' || loading === 'end_break'
              ? 'Saving...'
              : isOnBreak
                ? 'End Break'
                : 'Start Break'}
          </button>
        ) : null}

        {isClocked ? (
          <button
            type="button"
            disabled={loading !== null}
            onClick={() => openConfirmation('clock_out')}
            className="flex items-center gap-2 rounded-xl bg-slate-800 px-4 py-3 text-sm font-semibold text-red-200 ring-1 ring-red-400/30 disabled:opacity-60"
          >
            <LogOut className="h-4 w-4" />
            {loading === 'clock_out' ? 'Saving...' : 'Clock Out'}
          </button>
        ) : undoAvailable ? (
          <button
            type="button"
            disabled={loading !== null}
            onClick={() => void runAction('undo_clock_out')}
            className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            <RotateCcw className="h-4 w-4" />
            {loading === 'undo_clock_out' ? 'Saving...' : 'Undo Clock Out'}
          </button>
        ) : (
          <button
            type="button"
            disabled={loading !== null || clockInBlocked}
            onClick={() => void runAction('clock_in')}
            className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            {loading === 'clock_in' ? 'Saving...' : 'Clock In'}
          </button>
        )}
      </div>

      {undoAvailable && !clockInBlocked ? (
        <div className="mx-auto mt-2 flex max-w-3xl justify-end">
          <button
            type="button"
            disabled={loading !== null}
            onClick={() => void runAction('clock_in')}
            className="text-xs font-medium text-slate-400 underline-offset-2 hover:text-white hover:underline disabled:opacity-60"
          >
            Start a new shift instead
          </button>
        </div>
      ) : null}

      {notice ? (
        <p className="mx-auto mt-2 max-w-3xl text-xs text-emerald-200">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="mx-auto mt-2 max-w-3xl text-xs text-red-300">{error}</p>
      ) : null}

      {!entry && recentClockOut && (truckWeather || weatherLoading) ? (
        <div className="mx-auto mt-3 max-w-3xl">{weatherReminder}</div>
      ) : null}

      {confirmAction && entry ? (
        <div
          className="fixed inset-0 z-[230] flex items-end justify-center bg-black/70 p-4 sm:items-center"
          onClick={closeConfirmation}
        >
          <div
            className="max-h-[calc(100dvh-2rem)] w-full max-w-sm space-y-4 overflow-y-auto rounded-2xl border border-white/10 bg-slate-900 p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div>
              <p className="text-base font-semibold text-white">
                {confirmAction === 'clock_out'
                  ? 'Clock out now?'
                  : confirmAction === 'start_break'
                    ? 'Are you sure you want to start your break?'
                    : 'Are you sure you want to end your break?'}
              </p>
              <p className="mt-1 text-sm text-slate-400">
                {confirmAction === 'clock_out' ? (
                  <>
                    You clocked in at {formatClockTime(entry.startedAt)} and
                    have been on the clock for {formatHoursMinutes(elapsedMs)}.
                    {isOnBreak ? ' Your break will end too.' : ''}
                  </>
                ) : confirmAction === 'start_break' ? (
                  'Paid time will pause now and stay paused until you end the break.'
                ) : (
                  'Paid time will resume immediately when you confirm.'
                )}
              </p>
              {confirmAction === 'clock_out' ? (
                <p className="mt-2 text-xs text-slate-500">
                  Just stepping away? Use Start Break instead so your shift
                  stays open.
                </p>
              ) : null}
            </div>
            {confirmAction === 'clock_out' ? weatherReminder : null}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={closeConfirmation}
                className="flex-1 rounded-lg bg-white/10 py-3 text-sm font-semibold text-white hover:bg-white/20"
              >
                {confirmAction === 'end_break'
                  ? 'Stay on break'
                  : 'Keep working'}
              </button>
              <button
                type="button"
                disabled={
                  !confirmArmed ||
                  loading !== null ||
                  (confirmAction === 'clock_out' && weatherLoading)
                }
                onClick={() => void runAction(confirmAction)}
                className={`flex-1 rounded-lg py-3 text-sm font-semibold text-white disabled:opacity-40 ${
                  confirmAction === 'clock_out'
                    ? 'bg-red-600'
                    : confirmAction === 'start_break'
                      ? 'bg-amber-600'
                      : 'bg-emerald-600'
                }`}
              >
                {loading === confirmAction ? (
                  <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                ) : (
                  <>
                    {confirmAction === 'clock_out'
                      ? 'Yes, clock out'
                      : confirmAction === 'start_break'
                        ? 'Yes, start break'
                        : 'Yes, end break'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {meterAssets ? (
        <div className="fixed inset-0 z-[230] flex items-end justify-center bg-black/70 p-4 sm:items-center">
          <div className="w-full max-w-sm space-y-3 rounded-2xl border border-white/10 bg-slate-900 p-4">
            <p className="text-sm font-semibold text-white">
              {meterVehicle?.name ?? 'Vehicle'} · machine hours
            </p>
            {meterAssets.map((a) => (
              <div key={a.id} className="space-y-1">
                <label
                  htmlFor={`meter-${a.id}`}
                  className="text-xs text-slate-400"
                >
                  {a.name} —{' '}
                  {a.meter_type === 'hours' ? 'engine hours' : 'odometer miles'}
                </label>
                <input
                  id={`meter-${a.id}`}
                  type="number"
                  inputMode="decimal"
                  value={meterValues[a.id] ?? ''}
                  onChange={(e) =>
                    setMeterValues((prev) => ({
                      ...prev,
                      [a.id]: e.target.value,
                    }))
                  }
                  placeholder={
                    a.current_meter != null ? `> ${a.current_meter}` : '0'
                  }
                  className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2.5 text-base outline-none focus:border-white/40"
                />
              </div>
            ))}
            {meterError ? (
              <p className="text-xs text-red-400">{meterError}</p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMeterAssets(null)}
                className="flex-1 rounded-lg bg-white/10 py-2.5 text-sm font-medium hover:bg-white/20"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => void submitMeters()}
                disabled={meterSaving}
                className="flex-1 rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold hover:bg-emerald-500 disabled:opacity-60"
              >
                {meterSaving ? (
                  <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                ) : (
                  'Save'
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
