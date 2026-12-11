'use client'

import { useQuery } from '@tanstack/react-query'
import type { FleetTracker } from '@/lib/fleet-tracking'
import FleetDriverAssignments from '../fleet-driver-assignments'

export default function CalendarVehicleAssignments() {
  const vehicles = useQuery({
    queryKey: ['fleet-trackers'],
    queryFn: async (): Promise<{ trackers: FleetTracker[] }> => {
      const response = await fetch('/api/admin/fleet/trackers', {
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Unable to load vehicle assignments.')
      return response.json()
    },
    refetchInterval: 30000,
  })
  if (vehicles.isPending)
    return (
      <p className="text-muted-foreground text-xs" role="status">
        Loading vehicles…
      </p>
    )
  if (vehicles.error)
    return (
      <div
        role="alert"
        className="rounded-lg border border-red-400/30 p-3 text-sm"
      >
        {vehicles.error.message}{' '}
        <button
          type="button"
          className="underline"
          onClick={() => void vehicles.refetch()}
        >
          Try again
        </button>
      </div>
    )
  if (!vehicles.data?.trackers?.some((vehicle) => vehicle.enabled)) return null
  return <FleetDriverAssignments trackers={vehicles.data.trackers} compact />
}
