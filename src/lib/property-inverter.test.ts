// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const read = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ abortSignal: () => ({ maybeSingle: read }) }),
      }),
    }),
  }),
}))
import {
  loadPropertyInverter,
  propertyInverterPayloadSchema,
} from './property-inverter'
const now = Date.parse('2026-12-20T23:00:00Z')
const payload = {
  stationId: 'shed-inverter',
  observedAt: new Date(now).toISOString(),
  battery_voltage_v: 52.6,
  inverter_soc_pct: 100,
  inverter_temperature_c: 31.4,
  dc_dc_temperature_c: 32.6,
}
beforeEach(() => read.mockReset())
it('requires all four finite bounded readings and rejects foreign fields', () => {
  expect(propertyInverterPayloadSchema.parse(payload)).toEqual(payload)
  expect(
    propertyInverterPayloadSchema.parse({
      ...payload,
      battery_voltage_v: 0,
      inverter_soc_pct: 0,
    }).inverter_soc_pct,
  ).toBe(0)
  for (const key of [
    'battery_voltage_v',
    'inverter_soc_pct',
    'inverter_temperature_c',
    'dc_dc_temperature_c',
  ]) {
    for (const value of [NaN, Infinity, '52', null, undefined, 151])
      expect(
        propertyInverterPayloadSchema.safeParse({ ...payload, [key]: value })
          .success,
      ).toBe(false)
  }
  expect(
    propertyInverterPayloadSchema.safeParse({
      ...payload,
      battery_voltage_v: -1,
    }).success,
  ).toBe(false)
  expect(
    propertyInverterPayloadSchema.safeParse({
      ...payload,
      inverter_soc_pct: 101,
    }).success,
  ).toBe(false)
  expect(
    propertyInverterPayloadSchema.safeParse({
      ...payload,
      inverter_temperature_c: -41,
    }).success,
  ).toBe(false)
  expect(
    propertyInverterPayloadSchema.safeParse({ ...payload, stationId: 'other' })
      .success,
  ).toBe(false)
  expect(
    propertyInverterPayloadSchema.safeParse({
      ...payload,
      battery_temperature_c: 31,
    }).success,
  ).toBe(false)
})
it('uses the sample clock for independent freshness and never verifies disputed SOC', async () => {
  const { stationId, observedAt, ...readings } = payload
  read.mockResolvedValue({
    data: {
      station_id: stationId,
      observed_at: observedAt,
      received_at: observedAt,
      readings,
    },
    error: null,
  })
  expect(await loadPropertyInverter(now + 60000)).toMatchObject({
    fresh: true,
    inverter_soc_pct: 100,
    soc_verified: false,
  })
  expect(await loadPropertyInverter(now + 60001)).toMatchObject({
    fresh: false,
  })
  expect(await loadPropertyInverter(now - 60001)).toMatchObject({
    fresh: false,
  })
  read.mockResolvedValue({ data: null, error: { message: 'offline' } })
  expect(await loadPropertyInverter(now)).toBeNull()
})

it('accepts optional signed battery power without requiring it from older firmware', () => {
  expect(
    propertyInverterPayloadSchema.parse(payload).battery_power_w,
  ).toBeUndefined()
  for (const battery_power_w of [-20000, -125.5, 0, 125.5, 20000]) {
    expect(
      propertyInverterPayloadSchema.parse({ ...payload, battery_power_w })
        .battery_power_w,
    ).toBe(battery_power_w)
  }
  for (const battery_power_w of [NaN, Infinity, -20001, 20001, null, '100']) {
    expect(
      propertyInverterPayloadSchema.safeParse({ ...payload, battery_power_w })
        .success,
    ).toBe(false)
  }
})

it('retains optional power from stored readings', async () => {
  const { stationId, observedAt, ...readings } = payload
  read.mockResolvedValue({
    data: {
      station_id: stationId,
      observed_at: observedAt,
      received_at: observedAt,
      readings: { ...readings, battery_power_w: -123.4 },
    },
    error: null,
  })
  expect(await loadPropertyInverter(now)).toMatchObject({
    battery_power_w: -123.4,
    fresh: true,
  })
})
