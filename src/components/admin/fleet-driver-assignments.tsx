'use client'

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FleetTracker } from '@/lib/fleet-tracking'

type Assignment = {
  tracker_id: string
  staff_user_id: string
  base_label: string
  enabled_at: string
}
type Drivers = {
  assignments: Assignment[]
  staff: { id: string; display_name: string }[]
}

export default function FleetDriverAssignments({
  trackers,
}: {
  trackers: FleetTracker[]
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
      className="rounded-xl border border-emerald-400/25 bg-slate-950/60 p-4"
    >
      <h3 className="font-semibold text-white">Who’s driving?</h3>
      <p className="mt-1 text-xs text-slate-400">
        Choose the technician taking each vehicle. Changes apply from now;
        earlier trips keep their recorded driver.
      </p>
      {drivers.error && (
        <p role="alert" className="mt-3 text-sm text-red-200">
          {drivers.error.message}
        </p>
      )}
      {drivers.isPending && (
        <p className="mt-3 text-sm text-slate-400">Loading drivers…</p>
      )}
      {drivers.data && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {trackers
            .filter((t) => t.enabled)
            .map((tracker) => (
              <DriverRow
                key={tracker.id}
                tracker={tracker}
                data={drivers.data}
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
}: {
  tracker: FleetTracker
  data: Drivers
  onSaved: () => Promise<void>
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
          staffUserId: staffId,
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
    <div className="rounded-lg border border-white/10 bg-slate-900/60 p-3">
      <p className="font-medium text-white">{tracker.name}</p>
      <p className="mt-1 text-xs text-slate-400">
        Current driver:{' '}
        {currentName ?? (current ? 'Inactive technician' : 'Not assigned')}
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs text-slate-300">
          Technician
          <select
            aria-label={`Technician for ${tracker.name}`}
            value={staffId}
            disabled={saving}
            onChange={(e) => {
              setStaffId(e.target.value)
              setMessage('')
            }}
            className="mt-1 min-h-11 w-full rounded-lg border border-white/20 bg-slate-950 px-2 text-sm text-white"
          >
            <option value="">Choose technician</option>
            {data.staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.display_name}
              </option>
            ))}
          </select>
        </label>
        {!current && (
          <label className="min-w-0 flex-1 text-xs text-slate-300">
            Vehicle base
            <select
              aria-label={`Base for ${tracker.name}`}
              value={baseId}
              disabled={saving}
              onChange={(e) => setBaseId(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-white/20 bg-slate-950 px-2 text-sm text-white"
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
            !staffId ||
            staffId === current?.staff_user_id ||
            (!current && !baseId)
          }
          onClick={() => void save()}
          aria-label={`Save driver for ${tracker.name}`}
          className="min-h-11 rounded-lg bg-emerald-500 px-3 text-sm font-semibold text-slate-950 disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save driver'}
        </button>
      </div>
      {otherVehicle && (
        <p className="mt-2 text-xs text-amber-200">
          Saving moves this technician from their other vehicle to{' '}
          {tracker.name}.
        </p>
      )}
      {current && (
        <p className="mt-2 text-xs text-slate-400">
          Base: {current.base_label}
        </p>
      )}
      {message && (
        <p
          role={failed ? 'alert' : 'status'}
          className={`mt-2 text-xs ${failed ? 'text-red-200' : 'text-emerald-200'}`}
        >
          {message}
        </p>
      )}
    </div>
  )
}
