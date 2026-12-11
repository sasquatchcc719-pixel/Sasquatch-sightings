import { CellularDataUsage } from '@/components/admin/ops/cellular-data-usage'
import { OperationsSchedule } from '@/components/admin/ops/operations-schedule'
import { TruckTemperatureButton } from '@/components/admin/ops/truck-temperature'
import { TruckWeatherCard } from '@/components/truck-weather-card'

export default function OperationsPage() {
  return (
    <OperationsSchedule
      weatherCard={
        <TruckWeatherCard
          compact
          temperature={
            <div className="grid min-w-0 grid-cols-2 items-stretch gap-1.5">
              <TruckTemperatureButton />
              <CellularDataUsage />
            </div>
          }
        />
      }
    />
  )
}
