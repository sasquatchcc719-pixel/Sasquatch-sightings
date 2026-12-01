'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, Loader2, Wrench, X as XIcon } from 'lucide-react'
import type { TruckmountOilSchedule } from '@/lib/ops/fleet-maintenance'

const hourFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 })

function hours(value: number | null) {
  return value == null ? '—' : `${hourFormat.format(value)} hr`
}

function OilChangeForm({ schedule }: { schedule: TruckmountOilSchedule }) {
  const [meters, setMeters] = useState(schedule)
  const [reading, setReading] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !reading.trim()) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const res = await fetch('/api/field/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ruleId: schedule.ruleId,
          reading: Number(reading),
        }),
      })
      const result = await res.json()
      if (!res.ok)
        throw new Error(result.error || 'Unable to save the oil change.')
      setMeters({ ...schedule, ...result })
      setReading('')
      setNotice(`Oil change saved at ${hours(result.lastMeter)}.`)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save the oil change.',
      )
    } finally {
      setSaving(false)
    }
  }

  const since =
    meters.currentMeter != null &&
    meters.lastMeter != null &&
    meters.currentMeter >= meters.lastMeter
      ? meters.currentMeter - meters.lastMeter
      : null
  const due =
    meters.currentMeter != null &&
    meters.nextMeter != null &&
    meters.currentMeter >= meters.nextMeter
  const inputId = `oil-hours-${schedule.ruleId}`

  return (
    <section className="space-y-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-white">Truckmount oil change</h2>
          <p className="mt-1 text-sm text-slate-300">{schedule.assetName}</p>
        </div>
        {due ? (
          <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200">
            Due
          </span>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <div>
          <dt className="text-slate-400">Last changed at</dt>
          <dd className="font-semibold tabular-nums">
            {hours(meters.lastMeter)}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Next due at</dt>
          <dd className="font-semibold tabular-nums">
            {hours(meters.nextMeter)}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Latest meter</dt>
          <dd className="tabular-nums">{hours(meters.currentMeter)}</dd>
        </div>
        <div>
          <dt className="text-slate-400">Since last change</dt>
          <dd className="tabular-nums">{hours(since)}</dd>
        </div>
      </dl>
      <form onSubmit={save} className="space-y-2">
        <label
          htmlFor={inputId}
          className="block text-sm font-medium text-slate-100"
        >
          Hour-meter reading at oil change
        </label>
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          required
          value={reading}
          disabled={saving}
          onChange={(event) => setReading(event.target.value)}
          className="w-full rounded-lg border border-white/20 bg-slate-950 px-3 py-2.5 text-base text-white focus:border-emerald-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={saving || !reading.trim()}
          className="flex min-h-11 w-full items-center justify-center rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Log oil change'}
        </button>
        {error ? (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-emerald-200">
            {notice}
          </p>
        ) : null}
      </form>
    </section>
  )
}

type MaintenanceTask = {
  id: string
  rule_id: string | null
  asset_id: string
  title: string
  status: string
  meter_at_trigger: number | null
  triggered_at: string
  asset_name: string
  meter_type: string
}

export default function CheckinPage() {
  const [tasks, setTasks] = useState<MaintenanceTask[]>([])
  const [oilSchedules, setOilSchedules] = useState<TruckmountOilSchedule[]>([])
  const [taskError, setTaskError] = useState('')
  const [tasksLoading, setTasksLoading] = useState(true)
  const [taskBusyId, setTaskBusyId] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/field/maintenance', { cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json()
        if (!res.ok)
          throw new Error(data.error || 'Unable to load maintenance.')
        setTasks(data.tasks ?? [])
        setOilSchedules(data.oilSchedules ?? [])
      })
      .catch(() =>
        setTaskError('Unable to load maintenance. Refresh to try again.'),
      )
      .finally(() => setTasksLoading(false))
  }, [])

  const resolveTask = async (
    taskId: string,
    action: 'complete' | 'dismiss',
  ) => {
    setTaskBusyId(taskId)
    setTaskError('')
    try {
      const res = await fetch('/api/field/maintenance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, action }),
      })
      if (!res.ok) throw new Error('Unable to update maintenance task.')
      setTasks((prev) => prev.filter((t) => t.id !== taskId))
    } catch {
      setTaskError('Unable to update maintenance task.')
    } finally {
      setTaskBusyId(null)
    }
  }

  const otherTasks = tasks.filter(
    (task) =>
      !oilSchedules.some((schedule) => schedule.ruleId === task.rule_id),
  )

  return (
    <main className="min-h-screen bg-slate-950 p-4 text-slate-100">
      <div className="mx-auto max-w-md space-y-4">
        <div className="flex items-center gap-3">
          <Link
            href="/tech"
            aria-label="Back to Tech Portal"
            className="text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Wrench className="h-5 w-5" /> Gears
          </h1>
        </div>

        {oilSchedules.map((schedule) => (
          <OilChangeForm key={schedule.ruleId} schedule={schedule} />
        ))}
        {taskError ? (
          <p role="alert" className="text-sm text-red-300">
            {taskError}
          </p>
        ) : null}

        {tasksLoading ? (
          <p className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : otherTasks.length > 0 ? (
          <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <Wrench className="h-4 w-4" /> Other maintenance due (
              {otherTasks.length})
            </p>
            <div className="space-y-2">
              {otherTasks.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center gap-2 rounded-lg bg-black/20 p-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-100">
                      {t.title}
                    </p>
                    <p className="text-xs text-slate-400">{t.asset_name}</p>
                  </div>
                  <button
                    type="button"
                    disabled={taskBusyId === t.id}
                    onClick={() => resolveTask(t.id, 'dismiss')}
                    title="Not now"
                    className="rounded-lg bg-white/10 p-2 hover:bg-white/20 disabled:opacity-40"
                  >
                    <XIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={taskBusyId === t.id}
                    onClick={() => resolveTask(t.id, 'complete')}
                    title="Done"
                    className="rounded-lg bg-green-600 p-2 hover:bg-green-500 disabled:opacity-40"
                  >
                    {taskBusyId === t.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : !taskError && oilSchedules.length === 0 ? (
          <p className="rounded-xl bg-white/5 p-4 text-sm text-slate-400">
            Nothing due right now.
          </p>
        ) : null}
      </div>
    </main>
  )
}
