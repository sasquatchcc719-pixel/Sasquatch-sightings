'use client'

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FleetTracker } from '@/lib/fleet-tracking'
import { Truck } from 'lucide-react'

type Assignment = {
  tracker_id: string
  staff_user_id: string | null
  base_label: string
  enabled_at: string
}
type Drivers = {
  assignments: Assignment[]
  staff: { id: string; display_name: string }[]
}

export default function FleetDriverAssignments({
  trackers,
  compact = false,
}: {
  trackers: FleetTracker[]
  compact?: boolean
}) {
  const client = useQueryClient()
  const drivers = useQuery({
    queryKey: ['fleet-drivers'],
    queryFn: async (): Promise<Drivers> => {
      const response = await fetch('/api/admin/fleet/drivers', {
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Unable to load vehicle drivers.')
      return response.json()
    },
    refetchInterval: 30000,
  })
  return (
    <section
      aria-label="Vehicle drivers"
      className={
        compact
          ? 'rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3'
          : 'rounded-xl border border-emerald-400/25 bg-slate-950/60 p-4'
      }
    >
      <h3
        className={`flex items-center gap-2 text-sm font-semibold ${compact ? '' : 'text-white'}`}
      >
        <Truck aria-hidden="true" className="size-4 text-emerald-500" />
        {compact ? 'Vehicles now' : 'Who’s driving?'}
      </h3>
      <p className={compact ? 'sr-only' : 'mt-1 text-xs text-slate-400'}>
        {compact
          ? 'Switch the current driver here. Changes apply now.'
          : 'Choose the technician taking each vehicle. Changes apply from now; earlier trips keep their recorded driver.'}
      </p>
      {drivers.error && (
        <p
          role="alert"
          className={`mt-3 text-sm ${compact ? 'text-red-700 dark:text-red-200' : 'text-red-200'}`}
        >
          {drivers.error.message}
        </p>
      )}
      {drivers.isPending && (
        <p className="mt-3 text-sm text-slate-400">Loading drivers…</p>
      )}
      {drivers.data && (
        <div
          className={`${compact ? 'mt-2 gap-2' : 'mt-3 gap-3'} grid sm:grid-cols-2`}
        >
          {[...trackers]
            .filter((t) => t.enabled)
            .sort(
              (a, b) =>
                Number(
                  Boolean(
                    drivers.data.assignments.find((x) => x.tracker_id === b.id)
                      ?.staff_user_id,
                  ),
                ) -
                Number(
                  Boolean(
                    drivers.data.assignments.find((x) => x.tracker_id === a.id)
                      ?.staff_user_id,
                  ),
                ),
            )
            .map((tracker) => (
              <DriverRow
                key={tracker.id}
                tracker={tracker}
                data={drivers.data}
                compact={compact}
                onSaved={async () => {
                  await Promise.all([
                    client.invalidateQueries({ queryKey: ['fleet-drivers'] }),
                    client.invalidateQueries({ queryKey: ['fleet-trackers'] }),
                    client.invalidateQueries({
                      queryKey: ['fleet-travel-status'],
                    }),
                    client.invalidateQueries({ queryKey: ['dispatch-day'] }),
                  ])
                }}
              />
            ))}
        </div>
      )}
    </section>
  )
}

function DriverRow({
  tracker,
  data,
  onSaved,
  compact,
}: {
  tracker: FleetTracker
  data: Drivers
  onSaved: () => Promise<void>
  compact: boolean
}) {
  const current = data.assignments.find((a) => a.tracker_id === tracker.id)
  const [staffId, setStaffId] = useState(current?.staff_user_id ?? '')
  useEffect(() => {
    setStaffId(current?.staff_user_id ?? '')
  }, [current?.staff_user_id])
  const [baseId, setBaseId] = useState(data.assignments[0]?.tracker_id ?? '')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const currentName = data.staff.find(
    (s) => s.id === current?.staff_user_id,
  )?.display_name
  const otherVehicle = data.assignments.find(
    (a) => a.staff_user_id === staffId && a.tracker_id !== tracker.id,
  )
  async function save() {
    setSaving(true)
    setMessage('')
    setFailed(false)
    try {
      const response = await fetch('/api/admin/fleet/drivers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackerId: tracker.id,
          staffUserId: staffId || null,
          ...(!current ? { baseTrackerId: baseId } : {}),
        }),
      })
      const result = await response.json()
      if (!response.ok || result.ok !== true)
        throw new Error(result.error || 'Unable to save driver.')
      setMessage('Driver saved.')
      await onSaved()
    } catch (error) {
      setFailed(true)
      setMessage(
        error instanceof Error ? error.message : 'Unable to save driver.',
      )
    } finally {
      setSaving(false)
    }
  }
  return (
    <div
      className={
        compact
          ? `grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 rounded-lg border p-2 ${current?.staff_user_id ? 'bg-background/75 border-emerald-500/30' : 'border-border bg-background/35'}`
          : 'rounded-lg border border-white/10 bg-slate-900/60 p-3'
      }
    >
      <p className={`font-medium ${compact ? 'text-sm' : 'text-white'}`}>
        {tracker.name}
      </p>
      <p className={compact ? 'sr-only' : 'mt-1 text-xs text-slate-400'}>
        Current driver:{' '}
        {currentName ??
          (current?.staff_user_id ? 'Inactive technician' : 'Not in use')}
      </p>
      <div
        className={
          compact
            ? 'flex min-w-0 items-center gap-2'
            : 'mt-3 flex flex-wrap items-end gap-2'
        }
      >
        <label
          className={`min-w-0 flex-1 text-xs ${compact ? 'text-muted-foreground' : 'text-slate-300'}`}
        >
          <span className={compact ? 'sr-only' : undefined}>Technician</span>
          <select
            aria-label={`Technician for ${tracker.name}`}
            value={staffId}
            disabled={saving}
            onChange={(e) => {
              setStaffId(e.target.value)
              setMessage('')
            }}
            className={
              compact
                ? 'border-border bg-background text-foreground min-h-11 w-full rounded-lg border px-2 text-sm'
                : 'mt-1 min-h-11 w-full rounded-lg border border-white/20 bg-slate-950 px-2 text-sm text-white'
            }
          >
            <option value="">Not in use</option>
            {data.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.display_name}
              </option>
            ))}
          </select>
        </label>
        {!current && (
          <label
            className={`min-w-0 flex-1 text-xs ${compact ? 'text-muted-foreground' : 'text-slate-300'}`}
          >
            Vehicle base
            <select
              aria-label={`Base for ${tracker.name}`}
              value={baseId}
              disabled={saving}
              onChange={(e) => setBaseId(e.target.value)}
              className={
                compact
                  ? 'border-border bg-background text-foreground mt-1 min-h-11 w-full rounded-lg border px-2 text-sm'
                  : 'mt-1 min-h-11 w-full rounded-lg border border-white/20 bg-slate-950 px-2 text-sm text-white'
              }
            >
              <option value="">Choose saved base</option>
              {data.assignments.map((a) => (
                <option key={a.tracker_id} value={a.tracker_id}>
                  {a.base_label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          disabled={
            saving ||
            staffId === (current?.staff_user_id ?? '') ||
            (!current && Boolean(staffId) && !baseId)
          }
          onClick={() => void save()}
          aria-label={`Save driver for ${tracker.name}`}
          className="min-h-11 rounded-lg bg-emerald-500 px-3 text-sm font-semibold text-slate-950 disabled:opacity-40"
        >
          {saving ? 'Saving…' : compact ? 'Save' : 'Save driver'}
        </button>
      </div>
      {otherVehicle && (
        <p
          className={`col-span-2 mt-2 text-xs ${compact ? 'text-amber-800 dark:text-amber-200' : 'text-amber-200'}`}
        >
          Saving moves this technician from their other vehicle to{' '}
          {tracker.name}.
        </p>
      )}
      {current && !compact && (
        <p className="mt-2 text-xs text-slate-400">
          Base: {current.base_label}
        </p>
      )}
      {message && (
        <p
          role={failed ? 'alert' : 'status'}
          className={`col-span-2 mt-2 text-xs ${failed ? (compact ? 'text-red-700 dark:text-red-200' : 'text-red-200') : compact ? 'text-emerald-700 dark:text-emerald-200' : 'text-emerald-200'}`}
        >
          {message}
        </p>
      )}
    </div>
  )
}
