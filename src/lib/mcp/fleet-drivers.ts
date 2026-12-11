import type { SupabaseClient } from '@supabase/supabase-js'

export async function readFleetVehicleDrivers(
  db: SupabaseClient,
  subject: string,
) {
  const [vehicles, assignments, staff] = await Promise.all([
    db
      .from('fleet_trackers')
      .select('id,name')
      .eq('enabled', true)
      .order('name'),
    db
      .from('fleet_dispatch_tracking')
      .select('tracker_id,staff_user_id,enabled_at'),
    db
      .from('staff_users')
      .select('id,display_name,user_id')
      .eq('is_active', true)
      .order('display_name'),
  ])
  if (vehicles.error || assignments.error || staff.error)
    throw new Error('Unable to load vehicle assignments.')
  return {
    current_user_staff_id:
      staff.data?.find((s) => s.user_id === subject)?.id ?? null,
    technicians: (staff.data ?? []).map((s) => ({
      id: s.id,
      name: s.display_name,
    })),
    vehicles: (vehicles.data ?? []).map((v) => {
      const assignment = assignments.data?.find((a) => a.tracker_id === v.id)
      return {
        id: v.id,
        name: v.name,
        driver_id: assignment?.staff_user_id ?? null,
        driver_name:
          staff.data?.find((s) => s.id === assignment?.staff_user_id)
            ?.display_name ?? null,
        assignment_version: assignment?.enabled_at ?? null,
      }
    }),
    assignments: assignments.data ?? [],
  }
}

export async function prepareVehicleDriver(
  db: SupabaseClient,
  subject: string,
  input: {
    vehicle_id: string
    technician_id: string | null
    base_vehicle_id?: string
  },
) {
  const current = await readFleetVehicleDrivers(db, subject)
  const vehicle = current.vehicles.find((v) => v.id === input.vehicle_id)
  const staffId =
    input.technician_id === 'me'
      ? current.current_user_staff_id
      : input.technician_id
  const technician = current.technicians.find((s) => s.id === staffId)
  if (!vehicle || (input.technician_id != null && !technician))
    throw new Error(
      'Choose an active vehicle and technician from list_fleet_vehicle_drivers.',
    )
  if (
    staffId &&
    !current.assignments.some((a) => a.tracker_id === vehicle.id) &&
    !current.assignments.some((a) => a.tracker_id === input.base_vehicle_id)
  ) {
    throw new Error(
      'This vehicle needs a saved base. Choose an existing base_vehicle_id before assigning its driver.',
    )
  }
  const displaced = current.vehicles.filter(
    (v) => staffId && v.driver_id === staffId && v.id !== vehicle.id,
  )
  return {
    payload: {
      tracker_id: vehicle.id,
      staff_user_id: staffId,
      base_tracker_id: input.base_vehicle_id ?? null,
      expected_assignments: current.assignments,
      vehicle_name: vehicle.name,
      driver_name: technician?.name ?? null,
    },
    preview: {
      action: 'Change current vehicle driver',
      vehicle: vehicle.name,
      before: vehicle.driver_name ?? 'Not in use',
      after: technician?.name ?? 'Not in use',
      other_vehicles_becoming_unassigned: displaced.map((v) => v.name),
      effects: [
        'Applies now, independently of the calendar date.',
        'Earlier trips retain their recorded drivers. Machine-hour check-ins follow the assigned vehicle.',
      ],
    },
  }
}

export async function executeVehicleDriver(
  payload: Record<string, unknown>,
  db: SupabaseClient,
) {
  const { error } = await db.rpc('set_fleet_vehicle_driver_checked', {
    p_tracker_id: payload.tracker_id,
    p_staff_user_id: payload.staff_user_id,
    p_base_tracker_id: payload.base_tracker_id,
    p_expected_assignments: payload.expected_assignments,
  })
  if (error)
    throw new Error(
      error.code === '40001'
        ? 'Vehicle assignments changed. Read them again and prepare a new preview.'
        : 'Unable to save vehicle driver. Check the active vehicle, technician and saved base.',
    )
  return {
    vehicle_id: payload.tracker_id,
    vehicle: payload.vehicle_name,
    driver: payload.driver_name,
    effect: `${payload.vehicle_name} is now ${payload.driver_name ? `assigned to ${payload.driver_name}` : 'not in use'}.`,
  }
}
