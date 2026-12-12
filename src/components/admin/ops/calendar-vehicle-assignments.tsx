'use client'

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  type ReactNode,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { driversForDate, type VehiclePlans } from '@/lib/fleet-driver-plans'

type Context = {
  data?: VehiclePlans
  error: string
  saving: boolean
  message: string
  save: (
    date: string,
    trackerId: string,
    staffId: string | null,
  ) => Promise<void>
}
const PlansContext = createContext<Context | null>(null)

export function CalendarVehicleProvider({
  date,
  children,
}: {
  date: string
  children: ReactNode
}) {
  const client = useQueryClient()
  const shift = (days: number) =>
    new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10)
  const from = shift(-42),
    to = shift(42)
  const plans = useQuery({
    queryKey: ['fleet-drivers', from, to],
    queryFn: async (): Promise<VehiclePlans> => {
      const response = await fetch(
        `/api/admin/fleet/drivers?from=${from}&to=${to}`,
        { cache: 'no-store' },
      )
      if (!response.ok)
        throw new Error('Vehicle plans unavailable. Try refreshing.')
      const data = await response.json()
      if (
        !['vehicles', 'staff', 'defaults', 'plans'].every((key) =>
          Array.isArray(data[key]),
        )
      )
        throw new Error('Vehicle plans unavailable. Try refreshing.')
      return data
    },
    refetchInterval: 30000,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  async function save(
    workDate: string,
    trackerId: string,
    staffId: string | null,
  ) {
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const response = await fetch('/api/admin/fleet/drivers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: workDate,
          trackerId,
          staffUserId: staffId,
        }),
      })
      const result = await response.json()
      if (!response.ok)
        throw new Error(result.error || 'Unable to save vehicle plan.')
      await Promise.all(
        [
          'fleet-drivers',
          'fleet-trackers',
          'fleet-travel-status',
          'dispatch-day',
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      )
      setMessage(`Vehicle plan saved for ${workDate}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save vehicle plan.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <PlansContext.Provider
      value={{
        data: plans.data,
        error: error || plans.error?.message || '',
        saving,
        message,
        save,
      }}
    >
      <div className="space-y-3 sm:space-y-6">{children}</div>
    </PlansContext.Provider>
  )
}

export function CalendarVehicleSelect({
  date,
  staffId,
  staffName,
}: {
  date: string
  staffId: string
  staffName: string
}) {
  const context = useContext(PlansContext)
  if (!context) return null
  const choices = context.data ? driversForDate(context.data, date) : []
  const vehicle = choices.find((v) => v.staffId === staffId)
  return (
    <select
      aria-label={`Vehicle for ${staffName} on ${date}`}
      title={`Vehicle for ${staffName} on ${date}`}
      value={vehicle?.id ?? ''}
      disabled={context.saving || !context.data}
      onChange={(e) => {
        const selected = e.target.value
        if (selected) void context.save(date, selected, staffId)
        else if (vehicle) void context.save(date, vehicle.id, null)
      }}
      className="h-6 max-w-24 min-w-0 rounded border border-slate-300 bg-white px-1 text-[10px] font-medium text-slate-700 disabled:opacity-60"
    >
      <option value="">{context.data ? 'No vehicle' : 'Loading…'}</option>
      {choices.map((v) => (
        <option key={v.id} value={v.id}>
          {v.name}
        </option>
      ))}
    </select>
  )
}

export default function CalendarVehicleAssignments({
  date,
  compact = false,
}: {
  date: string
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) dialog.current?.showModal()
    else if (dialog.current?.open) dialog.current.close()
  }, [open])
  const context = useContext(PlansContext)
  if (!context) return null
  return (
    <>
      <button
        type="button"
        aria-label={`Vehicle plan for ${date}`}
        title={`Vehicle plan for ${date}`}
        onClick={() => setOpen(true)}
        className={
          compact
            ? 'inline-flex size-6 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-200'
            : 'border-border inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs hover:bg-white/10'
        }
      >
        <Truck aria-hidden="true" className="size-3.5" />
        {!compact && 'Vehicles'}
      </button>
      <dialog
        ref={dialog}
        aria-label={`Vehicles for ${date}`}
        onClose={() => setOpen(false)}
        className="bg-card text-foreground m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border p-5 shadow-xl backdrop:bg-black/60"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-semibold">Vehicles · {date}</h2>
          <button
            type="button"
            aria-label="Close vehicle plan"
            className="size-9"
            onClick={() => setOpen(false)}
          >
            ×
          </button>
        </div>
        <p className="text-muted-foreground text-xs">
          For this date only. Other days keep their own plan.
        </p>
        {context.data?.staff.map((staff) => (
          <label
            key={staff.id}
            className="flex items-center justify-between gap-3 py-1 text-sm"
          >
            {staff.display_name}
            <CalendarVehicleSelect
              date={date}
              staffId={staff.id}
              staffName={staff.display_name}
            />
          </label>
        ))}
        {context.error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-300">
            {context.error}
          </p>
        )}
        {context.message && (
          <p
            role="status"
            className="text-xs text-emerald-700 dark:text-emerald-300"
          >
            {context.message}
          </p>
        )}
      </dialog>
    </>
  )
}

export function CalendarVehicleFeedback() {
  const context = useContext(PlansContext)
  return context?.error ? (
    <p role="alert" className="text-xs text-red-700 dark:text-red-300">
      {context.error}
    </p>
  ) : null
}
