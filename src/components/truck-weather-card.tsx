'use client'

import {
  createContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { MoonStar, RefreshCw } from 'lucide-react'
import type { TruckWeather } from '@/lib/tech/truck-weather'

export const OutdoorTemperatureContext = createContext<number | null>(null)

const REFRESH_MS = 15 * 60_000

export function TruckWeatherCard({ temperature }: { temperature?: ReactNode }) {
  const [weather, setWeather] = useState<TruckWeather | null>(null)
  const [loading, setLoading] = useState(true)
  const requestId = useRef(0)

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
      className={`overflow-hidden rounded-2xl border p-3 shadow-lg ${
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
        <button
          type="button"
          aria-label="Refresh Palmer Lake weather"
          disabled={loading}
          onClick={() => void refresh()}
          className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-2" role="status">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-300">
            Current outdoor
          </p>
          <p
            className="font-mono text-2xl font-bold tracking-tight tabular-nums"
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
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-300">
            Overnight low
          </p>
          <p className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${cold ? 'text-amber-200' : ''}`}>
            {weather?.lowF != null ? `${Math.round(weather.lowF)}°F` : '—'}
          </p>
        </div>
      </div>
      {temperature && (
        <OutdoorTemperatureContext.Provider value={weather?.currentF ?? null}>
          <div className="mt-2 w-full min-w-0">{temperature}</div>
        </OutdoorTemperatureContext.Provider>
      )}
      <p className="mt-2 text-[10px] leading-tight text-slate-400">
        NWS
        {observed ? ` · Observed ${observed} MT` : ''}
        {updated ? ` · Forecast ${updated} MT` : ''}
        {weather?.lowF == null && !loading ? ' · Forecast unavailable' : ''}
        {' · 15 min refresh'}
      </p>
    </section>
  )
}
