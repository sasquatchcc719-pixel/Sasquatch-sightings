'use client'

import {
  createContext,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ChevronDown, MoonStar, RefreshCw } from 'lucide-react'
import type { TruckWeather } from '@/lib/tech/truck-weather'

export const OutdoorTemperatureContext = createContext<number | null>(null)

const REFRESH_MS = 15 * 60_000

export function TruckWeatherCard({
  temperature,
  compact = false,
}: {
  temperature?: ReactNode
  compact?: boolean
}) {
  const [weather, setWeather] = useState<TruckWeather | null>(null)
  const [loading, setLoading] = useState(true)
  const requestId = useRef(0)
  const detailsId = useId()
  const [detailsOpen, setDetailsOpen] = useState(false)

  const refresh = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    try {
      const response = await fetch('/api/tech/truck-weather', {
        cache: 'no-store',
        signal: AbortSignal.timeout(12_000),
      })
      if (!response.ok) throw new Error('Forecast unavailable')
      const next: TruckWeather = await response.json()
      if (id === requestId.current)
        setWeather({
          ...next,
          lowF:
            Number.isFinite(next.lowF) &&
            Number.isFinite(Date.parse(next.forecastUpdatedAt ?? ''))
              ? next.lowF
              : null,
          currentF:
            Number.isFinite(next.currentF) &&
            Number.isFinite(Date.parse(next.observedAt ?? ''))
              ? next.currentF
              : null,
        })
    } catch {
      if (id === requestId.current) setWeather(null)
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const requests = requestId
    void refresh()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const interval = window.setInterval(onVisible, REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      requests.current++
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [refresh])

  const cold = weather?.cold ?? false
  const formatClock = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver',
    hour: 'numeric',
    minute: '2-digit',
  })
  const updated =
    weather?.forecastUpdatedAt && weather.lowF != null
      ? formatClock.format(new Date(weather.forecastUpdatedAt))
      : null
  const observed =
    weather?.observedAt && weather.currentF != null
      ? formatClock.format(new Date(weather.observedAt))
      : null

  return (
    <section
      aria-label="Palmer Lake weather"
      className={`overflow-hidden rounded-2xl border shadow-lg ${compact ? 'p-2.5' : 'p-3'} ${
        cold
          ? 'border-amber-300/40 bg-gradient-to-br from-amber-950/90 to-slate-950 text-amber-50 shadow-amber-950/20'
          : 'border-cyan-300/20 bg-gradient-to-br from-slate-900 to-cyan-950/80 text-slate-100 shadow-cyan-950/20'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <MoonStar className="h-4 w-4 text-cyan-200" />
          Palmer Lake
        </p>
        <div className="flex items-center gap-1">
          {compact ? (
            <button
              type="button"
              aria-label="Weather details"
              aria-controls={detailsId}
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((open) => !open)}
              className="flex items-center gap-1 rounded-lg px-1.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 sm:hidden"
            >
              Details
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 ${detailsOpen ? 'rotate-180' : ''}`}
              />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Refresh Palmer Lake weather"
            disabled={loading}
            onClick={() => void refresh()}
            className={`rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-50 ${compact ? 'p-1.5' : 'p-2'}`}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
      <div
        className={`grid grid-cols-2 gap-2 ${compact ? 'mt-0.5' : 'mt-1'}`}
        role="status"
      >
        <div className="min-w-0">
          <p className="text-[11px] font-medium tracking-wide text-slate-300 uppercase">
            Current outdoor
          </p>
          <p
            className={`font-mono font-bold tracking-tight tabular-nums ${compact ? 'text-lg leading-tight' : 'text-2xl'}`}
            title={
              weather?.currentF != null
                ? (weather.stationName ?? undefined)
                : undefined
            }
          >
            {weather?.currentF != null
              ? `${Math.round(weather.currentF)}°F`
              : '—'}
          </p>
        </div>
        <div className="min-w-0 border-l border-white/15 pl-3">
          <p className="text-[11px] font-medium tracking-wide text-slate-300 uppercase">
            Overnight low
          </p>
          <p
            className={`font-mono font-bold tracking-tight tabular-nums ${compact ? 'text-lg leading-tight' : 'text-2xl'} ${cold ? 'text-amber-200' : ''}`}
          >
            {weather?.lowF != null ? `${Math.round(weather.lowF)}°F` : '—'}
          </p>
        </div>
      </div>
      <div
        id={detailsId}
        className={compact && !detailsOpen ? 'hidden sm:block' : undefined}
      >
        {temperature && (
          <OutdoorTemperatureContext.Provider value={weather?.currentF ?? null}>
            <div className={`w-full min-w-0 ${compact ? 'mt-1.5' : 'mt-2'}`}>
              {temperature}
            </div>
          </OutdoorTemperatureContext.Provider>
        )}
        <p
          className={`text-[10px] leading-tight text-slate-400 ${compact ? 'mt-1.5' : 'mt-2'}`}
        >
          NWS
          {observed ? ` · Observed ${observed} MT` : ''}
          {updated ? ` · Forecast ${updated} MT` : ''}
          {weather?.lowF == null && !loading ? ' · Forecast unavailable' : ''}
          {' · 15 min refresh'}
        </p>
      </div>
    </section>
  )
}
