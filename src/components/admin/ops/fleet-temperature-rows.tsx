'use client'

import { useQuery } from '@tanstack/react-query'
import { TruckTemperatureButton } from './truck-temperature'
import { CellularDataUsage } from './cellular-data-usage'

export function FleetTemperatureRows() {
  const query = useQuery({
    queryKey: ['fleet-temperature-vehicles'],
    queryFn: async (): Promise<{
      trackers: { id: string; name: string; enabled: boolean }[]
    }> => {
      const response = await fetch('/api/admin/fleet/trackers', {
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Vehicle sensors unavailable')
      return response.json()
    },
    refetchInterval: 60000,
  })
  if (query.isError)
    return (
      <p className="py-1 text-xs text-slate-300">Vehicle sensors unavailable</p>
    )
  if (!query.data)
    return (
      <p className="py-1 text-xs text-slate-300">Loading vehicle sensors…</p>
    )
  return (
    <div className="divide-y divide-white/10">
      {query.data.trackers
        .filter((t) => t.enabled)
        .map((t) => (
          <div key={t.id} className="flex items-center py-0.5">
            <TruckTemperatureButton trackerId={t.id} label={t.name} compact />
            <CellularDataUsage trackerId={t.id} label={t.name} />
          </div>
        ))}
    </div>
  )
}
