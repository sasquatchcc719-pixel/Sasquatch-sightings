import { describe, expect, it } from 'vitest'
import { restorationVisitReview } from './restoration-visit-review'

const visit = {
  id: 'first-monitor', visit_type: 'monitor', status: 'in_progress',
  appointment_date: '2026-12-31', restoration_visit_note: null,
  ops_appointment_line_items: [],
}
const starter = {
  today: '2026-12-31',
  air: [],
  points: [],
  photos: [],
  equipment: [],
}

describe('restoration visit review', () => {
  it('counts logged material readings and photos by visit ID, even on the same date', () => {
    const result = restorationVisitReview(visit, {
      ...starter,
      points: [{ restoration_readings: [
        { appointment_id: 'earlier-monitor' },
        { appointment_id: visit.id },
        { appointment_id: null },
      ] }],
      photos: [{ appointment_id: 'earlier-monitor' }],
    })
    expect(result).toMatchObject({ materials: 1, photos: 0, noteMissing: true })
    expect(result.missingAir).toEqual(['Affected area', 'Unaffected area', 'Outside'])
    expect(result.workMissing).toBe(false)
    expect(result.equipmentMissing).toBe(false)
  })

  it('accepts documented unavailability, excludes test entries and checks the outlet when a dehu ran', () => {
    const result = restorationVisitReview(visit, {
      ...starter,
      equipment: [{ catalog_code: 'DHM>>', placed_on: '2026-12-30', removed_on: '2026-12-31' }],
      air: [
        { appointment_id: visit.id, role: 'affected', reading_status: 'test' },
        { appointment_id: visit.id, role: 'outside', reading_status: 'unavailable' },
        { appointment_id: 'other', role: 'affected', reading_status: 'measured' },
        { appointment_id: visit.id, role: 'unaffected', reading_status: 'measured' },
      ],
    })
    expect(result.missingAir).toEqual(['Affected area', 'Dehu outlet'])
  })

  it('flags missing work and equipment for mitigation, but skips cancelled and future visits', () => {
    const mitigation = { ...visit, visit_type: 'mitigation' }
    expect(restorationVisitReview(mitigation, starter)).toMatchObject({
      workMissing: true, equipmentMissing: true,
    })
    expect(restorationVisitReview({ ...mitigation, status: 'cancelled' }, starter).showReminders).toBe(false)
    expect(restorationVisitReview({ ...mitigation, appointment_date: '2027-01-01' }, starter).showReminders).toBe(false)
  })
})
