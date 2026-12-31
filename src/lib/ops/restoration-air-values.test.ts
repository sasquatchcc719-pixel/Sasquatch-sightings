// @vitest-environment node
import { expect, it } from 'vitest'
import { airValues } from './restoration-air-values'
import { buildDryingReportData } from './pdf/drying-report-data'
import { loadVisitFacts } from './restoration-visit-note'

it('stores an unavailable entry without a measurement, preserving real zeros for measured air', () => {
  expect(airValues({ reading_status: 'unavailable' })).toEqual({
    reading_status: 'unavailable',
    temp_f: null,
    rh_pct: null,
  })
  expect(airValues({ temp_f: 0, rh_pct: '0' })).toEqual({
    reading_status: 'measured',
    temp_f: 0,
    rh_pct: 0,
  })
  expect(
    airValues({ reading_status: 'test', temp_f: 70, rh_pct: 44 }),
  ).toMatchObject({ reading_status: 'test' })
})
it.each([
  { reading_status: 'unavailable', temp_f: 1, rh_pct: 50 },
  { reading_status: 'test', temp_f: null, rh_pct: 50 },
  { reading_status: 'other', temp_f: 1, rh_pct: 50 },
  { temp_f: ' ', rh_pct: 50 },
  { temp_f: 1, rh_pct: null },
  { temp_f: 1, rh_pct: 101 },
])('rejects invalid values %o', (input) => expect(airValues(input)).toBeNull())

it('only gives the report and note generator measured air readings', async () => {
  const air = ['unavailable', 'measured', 'test'].map((reading_status, i) => ({
    role: 'affected',
    location: 'Bedroom',
    temp_f: i ? 70 * i : null,
    rh_pct: i ? 55 : null,
    reading_status,
    project_id: 'p',
    appointment_id: 'v',
    taken_at: '2026-12-30T16:00:00Z',
  }))
  const db = {
    from(table: string) {
      return {
        data: table === 'restoration_air_readings' ? air : [],
        select() {
          return this
        },
        is() {
          return this
        },
        order() {
          return this
        },
        in() {
          return this
        },
        maybeSingle() {
          return {
            data: {
              id: 'p',
              visit_type: 'mitigation',
              appointment_date: '2026-12-30',
            },
          }
        },
        eq(key: keyof (typeof air)[number], value: string) {
          this.data = this.data.filter((row) => row[key] === value)
          return this
        },
      }
    },
  }
  const report = await buildDryingReportData(db as never, 'p', false)
  const facts = await loadVisitFacts(db as never, {
    projectId: 'p',
    appointmentId: 'v',
  })
  for (const readings of [report?.data.airReadings, facts?.airReadings]) {
    expect(readings).toHaveLength(1)
    expect(readings?.[0]).toMatchObject({
      role: 'affected',
      tempF: 70,
      rhPct: 55,
    })
  }
})
