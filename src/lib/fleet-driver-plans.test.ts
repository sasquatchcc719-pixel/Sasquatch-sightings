import { expect, it } from 'vitest'
import { mountainDateKey, driversForDate } from './fleet-driver-plans'
it('uses Mountain midnight across standard and daylight time', () => {
  expect(mountainDateKey(new Date('2026-12-12T06:59:59Z'))).toBe('2026-12-11')
  expect(mountainDateKey(new Date('2026-12-12T07:00:00Z'))).toBe('2026-12-12')
  expect(mountainDateKey(new Date('2026-07-12T05:59:59Z'))).toBe('2026-07-11')
  expect(mountainDateKey(new Date('2026-07-12T06:00:00Z'))).toBe('2026-07-12')
})
it('isolates daily overrides, explicit no vehicle, defaults, and inactive staff', () => {
  const data = {
    vehicles: [{ id: 'van', name: 'Van' }],
    staff: [{ id: 'david', display_name: 'David' }],
    defaults: [{ tracker_id: 'van', staff_user_id: 'david' }],
    plans: [
      { work_date: '2026-12-12', tracker_id: 'van', staff_user_id: null },
    ],
  }
  expect(driversForDate(data, '2026-12-11')[0].staffId).toBe('david')
  expect(driversForDate(data, '2026-12-12')[0].staffId).toBe(null)
  expect(driversForDate(data, '2026-12-13')[0].staffId).toBe('david')
  expect(driversForDate({ ...data, staff: [] }, '2026-12-11')[0].staffId).toBe(
    null,
  )
})
