import Link from 'next/link'
import { techSuggestionsInboxPath } from '@/lib/tech/suggestions'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'
import { OperationsSchedule } from '@/components/admin/ops/operations-schedule'
import { FleetTemperatureRows } from '@/components/admin/ops/fleet-temperature-rows'
import { TruckWeatherCard } from '@/components/truck-weather-card'

export default async function OperationsPage() {
  const { canReview } = await getTechSuggestionAccess()
  return (
    <>
      {canReview && (
        <Link
          href={techSuggestionsInboxPath}
          className="mb-3 inline-flex rounded-lg border px-3 py-2 text-sm underline-offset-4 hover:underline"
        >
          Tech suggestions
        </Link>
      )}
      <OperationsSchedule
        weatherCard={
          <TruckWeatherCard
            compact
            temperature={
              <div className="min-w-0 rounded-lg border border-cyan-300/20 bg-white/5 p-1">
                <FleetTemperatureRows />
              </div>
            }
          />
        }
      />
    </>
  )
}
