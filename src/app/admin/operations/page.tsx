import { CellularDataUsage } from '@/components/admin/ops/cellular-data-usage'
import { OperationsSchedule } from '@/components/admin/ops/operations-schedule'
import { TruckTemperatureButton } from '@/components/admin/ops/truck-temperature'
import { TruckWeatherCard } from '@/components/truck-weather-card'

export default function OperationsPage() {
  return (
    <div className="space-y-5">
      <TruckWeatherCard
        temperature={
          <div className="grid w-full min-w-0 grid-cols-2 items-stretch gap-2">
            <TruckTemperatureButton />
            <CellularDataUsage />
          </div>
        }
      />
      <OperationsSchedule />
    </div>
  )
}
