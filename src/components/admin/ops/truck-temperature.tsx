'use client'

import { useContext, useId, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Thermometer, X } from 'lucide-react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  BOX_TRUCK_NAME,
  PROBE_STALE_MS,
  TEMPERATURE_HISTORY_RANGES,
  temperatureAlarm,
  type TruckTemperature,
} from '@/lib/truck-temperature'

import { OutdoorTemperatureContext } from '@/components/truck-weather-card'

const endpoint = '/api/admin/fleet/temperature'
type HistoryReading = {
  minute_at: string
  temperature_f: number
  low_f?: number
  high_f?: number
  outdoor_f?: number | null
  spread_f?: number | null
}
type TemperatureData = TruckTemperature & {
  vehicleName?: string | null
  history: HistoryReading[]
  outdoorHistoryUnavailable?: boolean
}

async function readTemperature(
  days?: number,
  trackerId?: string,
): Promise<TemperatureData> {
  const params = new URLSearchParams()
  if (days) params.set('days', String(days))
  if (trackerId) params.set('trackerId', trackerId)
  const response = await fetch(
    params.size ? `${endpoint}?${params}` : endpoint,
    {
      cache: 'no-store',
    },
  )
  if (response.status === 401) throw new Error('Unauthorized')
  if (!response.ok) throw new Error('Temperature unavailable')
  return response.json()
}

const formatTime = (time: number | string, includeDate = false) =>
  new Date(time).toLocaleString('en-US', {
    timeZone: 'America/Denver',
    ...(includeDate ? { month: 'short', day: 'numeric' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  })

export function TruckTemperatureButton({
  canEditAlarms = true,
  trackerId,
  label = BOX_TRUCK_NAME,
  compact = false,
}: {
  trackerId?: string
  label?: string
  compact?: boolean
  canEditAlarms?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const query = useQuery({
    queryKey: ['truck-temperature', trackerId ?? 'assigned'],
    queryFn: () => readTemperature(undefined, trackerId),
    refetchInterval: 30_000,
    retry: false,
  })
  const outdoorF = useContext(OutdoorTemperatureContext)
  const reading = query.data
  const vehicleLabel = reading?.vehicleName ?? label
  const stale =
    query.isError ||
    !reading?.receivedAt ||
    query.dataUpdatedAt - Date.parse(reading.receivedAt) > PROBE_STALE_MS
  const spread =
    !stale && reading?.temperatureF != null && outdoorF != null
      ? Math.round(reading.temperatureF - outdoorF)
      : null
  const alarm =
    !stale &&
    temperatureAlarm(
      reading?.temperatureF ?? null,
      reading?.lowF ?? null,
      reading?.highF ?? null,
    )

  if (
    query.error &&
    !reading &&
    (query.error as Error).message === 'Unauthorized'
  )
    return null

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal()
          setOpen(true)
        }}
        className={`flex w-full min-w-0 gap-1 text-left transition hover:bg-white/10 ${compact ? 'items-center rounded-md px-1.5 py-1' : 'min-h-16 items-start rounded-xl border px-2 py-2'} ${alarm ? 'border-amber-400/60 bg-amber-900/30' : 'border-cyan-300/25 bg-white/5'}`}
      >
        <span
          className={
            compact
              ? 'flex min-w-0 flex-1 items-center gap-2'
              : 'min-w-0 flex-1'
          }
        >
          <span className="flex items-center gap-1 text-[11px] leading-tight font-medium">
            <Thermometer
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 text-cyan-200"
            />
            <span className="min-w-0">{vehicleLabel}</span>
            {!compact && (
              <ChevronRight
                aria-hidden="true"
                className="ml-auto h-3.5 w-3.5 shrink-0 text-slate-300"
              />
            )}
          </span>
          <span
            className={
              compact
                ? 'ml-auto flex items-baseline gap-1.5'
                : 'mt-1 flex flex-wrap items-baseline gap-x-1.5'
            }
          >
            <span
              className={`font-mono font-bold tabular-nums ${compact ? 'text-sm' : 'text-lg'}`}
            >
              {reading?.temperatureF != null
                ? `${reading.temperatureF.toFixed(1)}°F`
                : '—'}
            </span>
            <span
              className={`text-xs ${alarm ? 'text-amber-200' : 'text-slate-300'}`}
            >
              {alarm
                ? `${alarm === 'low' ? 'Low' : 'High'} alarm`
                : reading?.temperatureF != null
                  ? stale
                    ? compact
                      ? 'Stale'
                      : `Last seen ${formatTime(reading.receivedAt!, true)} MT`
                    : 'Live'
                  : query.isPending
                    ? 'Checking…'
                    : query.isError
                      ? 'Unavailable'
                      : 'No probe reading'}
            </span>
          </span>
          {!compact && spread != null && (
            <span className="mt-1 block text-[11px] leading-tight text-slate-300">
              {spread === 0
                ? 'Same as outdoors'
                : `${Math.abs(spread)}°F ${spread > 0 ? 'warmer' : 'cooler'} than outdoors`}
            </span>
          )}
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border border-cyan-300/25 bg-slate-950 text-slate-100 backdrop:bg-black/65"
      >
        <div className="p-4 sm:p-6">
          <div className="flex items-center justify-between gap-4">
            <h2 id={titleId} className="text-lg font-semibold">
              {vehicleLabel} temperature
            </h2>
            <button
              type="button"
              aria-label="Close temperature history"
              onClick={() => dialog.current?.close()}
              className="rounded-lg p-2 hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {open && (
            <TemperatureDetails
              trackerId={trackerId}
              canEditAlarms={canEditAlarms}
            />
          )}
        </div>
      </dialog>
    </>
  )
}

function TemperatureDetails({
  canEditAlarms,
  trackerId,
}: {
  canEditAlarms: boolean
  trackerId?: string
}) {
  const [range, setRange] = useState<
    (typeof TEMPERATURE_HISTORY_RANGES)[number]
  >(TEMPERATURE_HISTORY_RANGES[0])
  const { days, bucketMinutes, interval } = range
  const showExtremes = days >= 30
  const query = useQuery({
    queryKey: ['truck-temperature', trackerId ?? 'assigned', days],
    queryFn: () => readTemperature(days, trackerId),
    refetchInterval: 60_000,
  })
  const data = query.data
  const history = data?.history ?? []
  const bucketMs = bucketMinutes * 60_000
  const showDatesOnly =
    days >= 30 &&
    history.length > 1 &&
    Date.parse(history[history.length - 1].minute_at) -
      Date.parse(history[0].minute_at) >=
      2 * 86_400_000
  const points = history.flatMap((reading, index) => {
    const time = Date.parse(reading.minute_at)
    const previous = index > 0 ? Date.parse(history[index - 1].minute_at) : time
    const point = {
      time,
      temperature: reading.temperature_f,
      outdoor: reading.outdoor_f ?? null,
      spread: reading.spread_f ?? null,
      extremes:
        reading.low_f == null || reading.high_f == null
          ? null
          : [
              Number(reading.low_f.toFixed(1)),
              Number(reading.high_f.toFixed(1)),
            ],
    }
    return time - previous > bucketMs
      ? [
          {
            time: previous + bucketMs,
            temperature: null,
            outdoor: null,
            spread: null,
            extremes: null,
          },
          point,
        ]
      : [point]
  })

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Temperature history</h3>
        <div className="flex gap-1 rounded-lg bg-slate-900 p-1">
          {TEMPERATURE_HISTORY_RANGES.map((option) => (
            <button
              key={option.days}
              type="button"
              onClick={() => setRange(option)}
              aria-pressed={days === option.days}
              className={`rounded-md px-2 py-1.5 text-xs ${days === option.days ? 'bg-cyan-900 text-white' : 'text-slate-300'}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <ul
        aria-label="Temperature chart legend"
        className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-200"
      >
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-4 border-t-2 border-[#5eead4]"
          />
          Truck temperature
        </li>
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="w-4 border-t-2 border-dashed border-[#a5b4fc]"
          />
          Outdoor temperature (NWS)
        </li>
      </ul>
      <div className="mt-2 h-56 rounded-xl border border-white/10 bg-slate-900/70 pt-3">
        {points.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={points}
              margin={{ top: 6, right: 18, bottom: 8, left: 0 }}
              accessibilityLayer
            >
              <CartesianGrid stroke="#334155" vertical={false} />
              <XAxis
                dataKey="time"
                type="number"
                domain={['dataMin', 'dataMax']}
                tickFormatter={(value) =>
                  showDatesOnly
                    ? new Date(value).toLocaleDateString('en-US', {
                        timeZone: 'America/Denver',
                        month: 'short',
                        day: 'numeric',
                      })
                    : formatTime(value, days > 1)
                }
                tick={{ fill: '#cbd5e1', fontSize: 11 }}
                minTickGap={28}
              />
              <YAxis
                width={48}
                tickFormatter={(value) => `${Number(value.toFixed(1))}°F`}
                domain={['auto', 'auto']}
                tick={{ fill: '#cbd5e1', fontSize: 11 }}
              />
              <Tooltip
                content={({ active, payload }) => {
                  const point = payload?.[0]?.payload as
                    | (typeof points)[number]
                    | undefined
                  if (!active || point?.temperature == null) return null
                  return (
                    <div className="rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-xs text-slate-100 shadow-lg">
                      <p className="mb-1 font-medium">
                        {formatTime(point.time, true)} MT
                      </p>
                      <p className="text-teal-300">
                        Truck {point.temperature.toFixed(1)}°F
                      </p>
                      {point.outdoor != null && (
                        <p className="text-indigo-300">
                          Outdoor {point.outdoor.toFixed(1)}°F
                        </p>
                      )}
                      {point.spread != null && (
                        <p>
                          Spread {Math.abs(point.spread).toFixed(1)}°F
                          {point.spread > 0
                            ? ' warmer inside'
                            : point.spread < 0
                              ? ' cooler inside'
                              : ''}
                        </p>
                      )}
                      {showExtremes && point.extremes && (
                        <p>
                          Truck low–high {point.extremes[0]}–{point.extremes[1]}
                          °F
                        </p>
                      )}
                    </div>
                  )
                }}
              />
              {data?.lowF != null && (
                <ReferenceLine
                  y={data.lowF}
                  stroke="#38bdf8"
                  strokeDasharray="4 4"
                />
              )}
              {data?.highF != null && (
                <ReferenceLine
                  y={data.highF}
                  stroke="#fb923c"
                  strokeDasharray="4 4"
                />
              )}
              {showExtremes && (
                <Area
                  dataKey="extremes"
                  stroke="none"
                  fill="#5eead4"
                  fillOpacity={0.24}
                  isAnimationActive={false}
                />
              )}
              <Line
                name="Outdoor temperature"
                dataKey="outdoor"
                stroke="#a5b4fc"
                strokeWidth={2}
                strokeDasharray="5 4"
                isAnimationActive={false}
                dot={{ r: 2, strokeWidth: 0, fill: '#a5b4fc' }}
              />
              <Line
                name="Truck temperature"
                dataKey="temperature"
                stroke="#5eead4"
                strokeWidth={2}
                isAnimationActive={false}
                dot={{ r: 2, strokeWidth: 0, fill: '#5eead4' }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <p role="status" className="p-4 text-sm text-slate-300">
            {query.isError
              ? 'Unable to load temperature history.'
              : query.isPending
                ? 'Loading history…'
                : 'No readings in this time range.'}
          </p>
        )}
      </div>
      <p className="mt-2 text-xs text-slate-400">
        Mountain Time · {interval} averages
        {showExtremes && ' with highs and lows'}
        {data?.outdoorHistoryUnavailable &&
          ' · Outdoor history is temporarily unavailable'}
        {!data?.outdoorHistoryUnavailable &&
          points.length > 0 &&
          !points.some((point) => point.outdoor != null) &&
          ' · No matching outdoor readings in this time range'}
      </p>
      {canEditAlarms && data && (
        <AlarmSettings
          trackerId={trackerId}
          key={`${data.lowF}:${data.highF}`}
          lowF={data.lowF}
          highF={data.highF}
        />
      )}
    </>
  )
}

function AlarmSettings({
  trackerId,
  lowF,
  highF,
}: Pick<TruckTemperature, 'lowF' | 'highF'> & { trackerId?: string }) {
  const cache = useQueryClient()
  const [low, setLow] = useState(lowF?.toString() ?? '')
  const [high, setHigh] = useState(highF?.toString() ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const response = await fetch(
        trackerId ? `${endpoint}?trackerId=${trackerId}` : endpoint,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lowF: low === '' ? null : Number(low),
            highF: high === '' ? null : Number(high),
          }),
        },
      )
      if (!response.ok)
        throw new Error(
          (await response.json()).error || 'Unable to save alarm settings',
        )
      const updated = await response.json()
      cache.setQueriesData<TemperatureData>(
        { queryKey: ['truck-temperature', trackerId ?? 'assigned'] },
        (current) =>
          current
            ? { ...current, lowF: updated.lowF, highF: updated.highF }
            : current,
      )
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save alarm settings',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="mt-5 border-t border-white/10 pt-4">
      <h3 className="text-sm font-semibold">Temperature alarms</h3>
      <p className="mt-1 text-xs text-slate-300">
        Alerts go to your admin Telegram. Leave a limit blank to turn it off.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex-1 text-sm">
          Low limit (°F)
          <input
            className="mt-1 block w-full min-w-24 rounded-lg border border-slate-600 bg-slate-900 px-3 py-2"
            type="number"
            step="any"
            min="-67"
            max="257"
            value={low}
            onChange={(event) => setLow(event.target.value)}
          />
        </label>
        <label className="flex-1 text-sm">
          High limit (°F)
          <input
            className="mt-1 block w-full min-w-24 rounded-lg border border-slate-600 bg-slate-900 px-3 py-2"
            type="number"
            step="any"
            min="-67"
            max="257"
            value={high}
            onChange={(event) => setHigh(event.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={
            saving ||
            (low === (lowF?.toString() ?? '') &&
              high === (highF?.toString() ?? ''))
          }
          className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-600 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save limits'}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-300">
          {error}
        </p>
      )}
    </form>
  )
}
