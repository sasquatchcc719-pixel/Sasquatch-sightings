export type DriverPlan = {
  tracker_id: string
  staff_user_id: string | null
  work_date?: string
  updated_at?: string
}
export type VehiclePlans = {
  vehicles: { id: string; name: string }[]
  staff: { id: string; display_name: string }[]
  defaults: DriverPlan[]
  plans: DriverPlan[]
}
export function mountainDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Denver',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}
export function driversForDate(data: VehiclePlans, date: string) {
  return data.vehicles.map((vehicle) => {
    const row =
      data.plans.find(
        (p) => p.work_date === date && p.tracker_id === vehicle.id,
      ) ?? data.defaults.find((p) => p.tracker_id === vehicle.id)
    return {
      ...vehicle,
      staffId: data.staff.some((s) => s.id === row?.staff_user_id)
        ? row!.staff_user_id
        : null,
    }
  })
}
