'use client'

import { useEffect, useId, useState } from 'react'
import { ChevronDown, TrendingUp } from 'lucide-react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { TechHourlyWeek } from '@/lib/ops/tech-performance'
import { formatScheduleAmount } from './operations-schedule-utils'

const weekLabel = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

function formatWeek(value: string) {
  return weekLabel.format(new Date(`${value}T00:00:00Z`))
}

export function ScheduleWeekSummary({
  total,
  staffName,
  showEfficiency,
}: {
  total?: number
  staffName?: string
  showEfficiency: boolean
}) {
  const graphId = useId()
  const [expanded, setExpanded] = useState(false)
  const [weeks, setWeeks] = useState<TechHourlyWeek[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!showEfficiency) return
    const controller = new AbortController()
    async function refresh() {
      try {
        const response = await fetch('/api/admin/stats/schedule-efficiency', {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok) throw new Error('Efficiency unavailable')
        const result: { weeks: TechHourlyWeek[] } = await response.json()
        if (!controller.signal.aborted) {
          setWeeks(result.weeks)
          setFailed(false)
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    }
    void refresh()
    const interval = window.setInterval(() => void refresh(), 60_000)
    return () => {
      window.clearInterval(interval)
      controller.abort()
    }
  }, [showEfficiency])

  const current = weeks?.at(-1)
  const rate = current?.profitPerHour
  return (
    <div className="space-y-2.5">
      <div
        className={
          showEfficiency && total != null
            ? 'grid gap-2.5 sm:grid-cols-2'
            : undefined
        }
      >
        {total != null ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-green-600/20 bg-green-50 px-4 py-3">
            <span className="text-sm font-medium text-green-900">
              {staffName ? `${staffName} · Week Total` : 'Week Total'}
            </span>
            <span className="text-lg font-bold text-green-700">
              {formatScheduleAmount(total)}
            </span>
          </div>
        ) : null}
        {showEfficiency ? (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={graphId}
            onClick={() => setExpanded(!expanded)}
            className="border-border bg-card hover:bg-muted/60 flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition sm:px-4"
          >
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                <TrendingUp
                  aria-hidden="true"
                  className="size-4 shrink-0 text-emerald-500"
                />
                David’s hourly efficiency
              </span>
              <span className="text-muted-foreground block text-[11px]">
                This week · After labor / paid hour
                {failed && weeks
                  ? ' · Last reading'
                  : current?.provisional
                    ? ' · Provisional'
                    : ''}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-sm font-bold tabular-nums">
                {rate != null
                  ? `${formatScheduleAmount(rate)}/hr`
                  : failed
                    ? 'Unavailable'
                    : weeks
                      ? 'No recorded paid hours'
                      : 'Loading…'}
              </span>
              <ChevronDown
                className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </span>
          </button>
        ) : null}
      </div>
      {showEfficiency ? (
        <section
          id={graphId}
          aria-label="David’s hourly efficiency history"
          hidden={!expanded}
          className="border-border bg-card rounded-xl border p-4"
        >
          {expanded && weeks?.some((week) => week.profitPerHour !== null) ? (
            <>
              <p className="text-muted-foreground mb-2 text-xs">
                Last 12 weeks · Completed-job revenue minus the labor estimate,
                approved premiums, and earned bonuses, divided by paid hours.
              </p>
              {current && current.profitPerHour != null ? (
                <p className="mb-2 text-xs font-medium tabular-nums">
                  This week · {formatScheduleAmount(current.revenue)} revenue −{' '}
                  {formatScheduleAmount(current.laborCost)} labor across{' '}
                  {current.paidHours.toLocaleString('en-US')} paid hours
                </p>
              ) : null}
              <div className="h-52 min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={weeks}
                    margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke="currentColor"
                      opacity={0.15}
                    />
                    <XAxis
                      dataKey="startDate"
                      tickFormatter={formatWeek}
                      minTickGap={24}
                      tick={{ fill: 'currentColor', fontSize: 11 }}
                    />
                    <YAxis
                      width={58}
                      tickFormatter={(value: number) => `$${Math.round(value)}`}
                      tick={{ fill: 'currentColor', fontSize: 11 }}
                    />
                    <Tooltip
                      labelFormatter={(value) =>
                        `Week of ${formatWeek(String(value))}`
                      }
                      contentStyle={{
                        background: '#0f172a',
                        color: '#f8fafc',
                        borderColor: '#475569',
                      }}
                      formatter={(value, _name, entry) => {
                        const week = entry.payload as TechHourlyWeek
                        return [
                          `${formatScheduleAmount(Number(value))}/hr`,
                          `After labor / paid hour${week.provisional ? ' (provisional)' : ''}`,
                        ]
                      }}
                    />
                    <Line
                      dataKey="profitPerHour"
                      type="linear"
                      stroke="#10b981"
                      strokeWidth={2.5}
                      dot={{ r: 3 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              {failed
                ? 'Efficiency history is unavailable.'
                : weeks
                  ? 'No recorded paid hours in the last 12 weeks.'
                  : 'Loading efficiency history…'}
            </p>
          )}
        </section>
      ) : null}
    </div>
  )
}
