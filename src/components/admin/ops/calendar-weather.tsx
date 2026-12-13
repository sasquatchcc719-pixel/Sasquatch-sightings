'use client'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Cloud,
  CloudRain,
  CloudSun,
  Snowflake,
  Sun,
  Wind,
  X,
} from 'lucide-react'
import type {
  CalendarDayWeather,
  CalendarHourWeather,
} from '@/lib/ops/calendar-weather'
import { weatherDate } from '@/lib/ops/calendar-weather'
import styles from './calendar-weather.module.css'

type Daily = { location: string; updatedAt: string; days: CalendarDayWeather[] }
type Hourly = {
  location: string
  updatedAt: string
  hours: CalendarHourWeather[]
}
async function read<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok)
    throw new Error('Weather forecast is temporarily unavailable.')
  return response.json()
}
const hour = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Denver',
  hour: 'numeric',
})
export default function CalendarWeather({
  date,
  compact = false,
}: {
  date: string
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const today = weatherDate(new Date(now).toISOString())
  const futureEnd = weatherDate(new Date(now + 7 * 86400000).toISOString())
  const inRange = date >= today && date <= futureEnd
  const daily = useQuery({
    queryKey: ['calendar-weather'],
    queryFn: () => read<Daily>('/api/admin/ops/calendar-weather'),
    staleTime: 15 * 60_000,
    refetchInterval: 15 * 60_000,
    enabled: inRange,
    retry: 1,
  })
  const hourly = useQuery({
    queryKey: ['calendar-weather-hourly', date],
    queryFn: () => read<Hourly>(`/api/admin/ops/calendar-weather?date=${date}`),
    enabled: open,
    staleTime: 15 * 60_000,
    retry: 1,
  })
  const forecast = daily.data?.days.find((d) => d.date === date)
  const label = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
  useEffect(() => {
    const el = dialog.current
    if (open && el && !el.open) el.showModal()
    if (!open && el?.open) el.close()
  }, [open])
  if (!inRange)
    return (
      <span
        className="text-[10px] font-normal text-slate-400"
        title={
          date < today
            ? 'Historical weather is not shown'
            : 'NWS forecasts cover the next seven days'
        }
      >
        {compact ? '—' : date < today ? '—' : 'Forecast later'}
      </span>
    )
  const rain = /rain|shower|thunder/i.test(forecast?.summary ?? '')
  const precipitation = forecast?.snow
    ? 'snow'
    : rain && !forecast?.ice
      ? 'rain'
      : undefined
  const Particle = precipitation === 'snow' ? Snowflake : 'span'
  const Icon =
    forecast?.snow || forecast?.ice
      ? Snowflake
      : rain
        ? CloudRain
        : /mostly sunny|partly/i.test(forecast?.summary ?? '')
          ? CloudSun
          : /sunny|clear/i.test(forecast?.summary ?? '')
            ? Sun
            : Cloud
  const summary = forecast?.snow
    ? 'Snow'
    : forecast?.ice
      ? 'Icy mix'
      : forecast?.summary
  return (
    <>
      <button
        type="button"
        aria-label={`Weather for ${label}`}
        title={`Palmer Lake · ${forecast?.summary ?? (daily.isPending ? 'Loading forecast' : 'Forecast unavailable')} · Click for hourly weather`}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
        className={`inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium ${forecast?.snow || forecast?.ice ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-300' : 'text-slate-600 hover:bg-white/80'}`}
      >
        <span
          aria-hidden="true"
          className={styles.icon}
          data-precipitation={precipitation}
        >
          <Icon className="size-4" />
          {precipitation && (
            <span className={styles.motion}>
              <Cloud className={styles.cloud} />
              <Particle className={styles.particle} />
              <Particle className={styles.particle} />
              {precipitation === 'rain' && (
                <Particle className={styles.particle} />
              )}
            </span>
          )}
        </span>
        {!compact && (
          <span className="max-w-24 truncate">
            {daily.isPending
              ? '…'
              : forecast?.snow || forecast?.ice
                ? summary
                : forecast
                  ? ''
                  : '?'}
          </span>
        )}
        {!compact &&
          forecast?.highF !== null &&
          forecast?.highF !== undefined && (
            <span className="font-normal">{forecast.highF}°</span>
          )}
      </button>
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            onCancel={() => setOpen(false)}
            onClose={() => setOpen(false)}
            onClick={(e) => {
              if (e.target === e.currentTarget) setOpen(false)
            }}
            aria-label={`Hourly weather for ${label}`}
            className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-black/60"
          >
            <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b bg-white p-4">
              <div>
                <h2 className="text-base font-semibold">
                  {label} · Hourly weather
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Palmer Lake · Mountain Time · National Weather Service
                </p>
                {forecast && (
                  <p className="mt-2 text-sm">
                    {forecast.summary}
                    {forecast.highF !== null
                      ? ` · High ${forecast.highF}°F`
                      : ''}
                    {forecast.lowF !== null ? ` · Low ${forecast.lowF}°F` : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                autoFocus
                onClick={() => setOpen(false)}
                aria-label="Close hourly weather"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </header>
            <div className="p-4">
              {hourly.isPending && (
                <p className="text-sm text-slate-500">
                  Loading hourly forecast…
                </p>
              )}
              {hourly.error && (
                <div role="alert">
                  <p>{hourly.error.message}</p>
                  <button
                    type="button"
                    onClick={() => void hourly.refetch()}
                    className="mt-3 rounded-lg bg-sky-100 px-3 py-2 text-sm text-sky-800"
                  >
                    Retry forecast
                  </button>
                </div>
              )}
              {hourly.data && !hourly.data.hours.length && (
                <p className="text-sm text-slate-500">
                  An hourly forecast is not available for this date yet. NWS
                  forecasts cover approximately seven days.
                </p>
              )}
              {hourly.data && hourly.data.hours.length > 0 && (
                <>
                  <p className="mb-3 text-xs text-slate-500">
                    Precipitation percentages include rain, snow and mixed
                    precipitation. Only remaining forecast hours are shown.
                  </p>
                  <ol className="divide-y divide-slate-100">
                    {hourly.data.hours.map((row) => (
                      <li
                        key={row.at}
                        className={`grid grid-cols-[3.5rem_1fr_auto] gap-x-3 gap-y-1 rounded-md px-2 py-3 text-sm ${row.snow ? 'bg-sky-50' : ''}`}
                      >
                        <time dateTime={row.at} className="font-medium">
                          {hour.format(new Date(row.at))}
                        </time>
                        <span className="flex items-center gap-1.5">
                          {row.snow && (
                            <Snowflake
                              aria-label="Snow or wintry precipitation"
                              className="h-4 w-4 shrink-0 text-sky-600"
                            />
                          )}
                          {row.summary}
                        </span>
                        <span className="font-semibold">
                          {row.temperatureF}°F
                        </span>
                        <span className="col-start-2 text-xs text-slate-500">
                          {row.precipPercent === null
                            ? 'Precip. chance unavailable'
                            : `${row.precipPercent}% precip.`}
                          {row.wind && (
                            <>
                              {' '}
                              ·{' '}
                              <Wind
                                aria-hidden="true"
                                className="inline h-3 w-3"
                              />{' '}
                              {row.wind}
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {hourly.data?.updatedAt && (
                <p className="mt-3 text-xs text-slate-400">
                  Forecast updated{' '}
                  {new Date(hourly.data.updatedAt).toLocaleString('en-US', {
                    timeZone: 'America/Denver',
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}{' '}
                  MT
                </p>
              )}
            </div>
          </dialog>,
          document.body,
        )}
    </>
  )
}
