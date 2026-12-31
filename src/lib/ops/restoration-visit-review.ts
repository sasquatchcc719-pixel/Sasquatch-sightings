import { AIR_ROLES, type AirRole } from './restoration-psychrometry'

type Visit = {
  id: string
  appointment_date: string
  status: string
  visit_type: string | null
  restoration_visit_note: string | null
  ops_appointment_line_items: readonly unknown[]
}

type VisitEntry = { appointment_id: string | null }
type Placement = { catalog_code: string; placed_on: string; removed_on: string | null }

export function restorationVisitReview(visit: Visit | null, data: {
  today: string
  air: readonly (VisitEntry & { role: AirRole | null; reading_status: 'measured' | 'unavailable' | 'test' })[]
  points: readonly { restoration_readings: readonly VisitEntry[] }[]
  photos: readonly VisitEntry[]
  equipment: readonly Placement[]
}) {
  const materials = visit
    ? data.points.reduce((count, point) => count + point.restoration_readings.filter(
        reading => reading.appointment_id === visit.id,
      ).length, 0)
    : 0
  const photos = visit ? data.photos.filter(photo => photo.appointment_id === visit.id).length : 0

  // A cancelled or future visit can have uploaded records, but does not need
  // the same review reminders as a visit the technician could already work.
  if (!visit || visit.status === 'cancelled' || visit.appointment_date > data.today) {
    return { materials, photos, missingAir: [], noteMissing: false, workMissing: false, equipmentMissing: false, showReminders: false }
  }

  const equipmentOnDay = data.equipment.filter(unit =>
    unit.placed_on <= visit.appointment_date && (!unit.removed_on || unit.removed_on >= visit.appointment_date),
  )
  const airLogged = new Set(data.air.filter(reading =>
    reading.appointment_id === visit.id && reading.reading_status !== 'test',
  ).map(reading => reading.role))
  const hasDehu = equipmentOnDay.some(unit => unit.catalog_code.startsWith('DHM'))
  const missingAir = AIR_ROLES.filter(role =>
    (role.value !== 'dehu_outlet' || hasDehu) && !airLogged.has(role.value),
  ).map(role => role.label)

  return {
    materials,
    photos,
    missingAir,
    noteMissing: !visit.restoration_visit_note?.trim(),
    workMissing: visit.visit_type === 'mitigation' && !visit.ops_appointment_line_items.length,
    equipmentMissing: visit.visit_type === 'mitigation' && !equipmentOnDay.length,
    showReminders: true,
  }
}
