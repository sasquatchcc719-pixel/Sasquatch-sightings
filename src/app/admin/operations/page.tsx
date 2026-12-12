import { OperationsSchedule } from '@/components/admin/ops/operations-schedule'
import { FleetTemperatureRows } from '@/components/admin/ops/fleet-temperature-rows'
import { TruckWeatherCard } from '@/components/truck-weather-card'

export default function OperationsPage() {
  return (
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
  )
}
