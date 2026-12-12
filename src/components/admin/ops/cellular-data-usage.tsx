'use client'

import { useQuery } from '@tanstack/react-query'
import { Radio } from 'lucide-react'
type VehicleUsage = {
  trackerId: string
  percentUsed: number | null
  status: string
}

async function readUsage(): Promise<{ vehicles: VehicleUsage[] }> {
  const response = await fetch(
    '/api/admin/fleet/cellular-usage?scope=vehicles',
    {
      cache: 'no-store',
    },
  )
  if (response.status === 401) throw new Error('Unauthorized')
  if (!response.ok) throw new Error('Usage unavailable')
  return response.json()
}

export function CellularDataUsage({
  trackerId,
  label,
}: {
  trackerId: string
  label?: string
}) {
  const query = useQuery({
    queryKey: ['cellular-data-usage', 'vehicles'],
    queryFn: readUsage,
    refetchInterval: 5 * 60000,
    retry: false,
  })
  if (query.error && !query.data && query.error.message === 'Unauthorized')
    return null
  const vehicle = query.data?.vehicles.find((v) => v.trackerId === trackerId)
  const percent = vehicle?.percentUsed ?? null
  return (
    <div
      title={`${label ?? 'Vehicle'} cellular data`}
      className="flex w-24 shrink-0 items-center gap-1 px-1 text-[10px] text-slate-300"
    >
      <Radio aria-hidden="true" className="size-3 shrink-0 text-cyan-200" />
      <span className="sr-only">Cellular</span>
      {query.data && percent != null ? (
        <>
          <div
            role="progressbar"
            aria-label="Cellular data used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, Math.max(0, percent))}
            className="h-1.5 min-w-4 flex-1 overflow-hidden rounded-full bg-slate-700"
          >
            <div
              className={`h-full rounded-full ${percent >= 80 ? 'bg-amber-400' : 'bg-cyan-400'}`}
              style={{ width: `${Math.max(1, Math.min(100, percent))}%` }}
            />
          </div>
          <span className="shrink-0 tabular-nums">{percent.toFixed(1)}%</span>
        </>
      ) : (
        <span className="ml-auto">
          {query.isPending
            ? 'Checking…'
            : query.isError || vehicle?.status === 'unavailable'
              ? 'Unavailable'
              : vehicle?.status === 'not_linked'
                ? 'Not linked'
                : 'No cap'}
        </span>
      )}
      {query.isError && query.data && <span>Stale</span>}
    </div>
  )
}
