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
  loadPropertyBatteryBank,
  propertyBatteryBankPayloadSchema,
} from './property-battery-bank'
const now = Date.parse('2026-12-21T03:00:00Z')
const payload = {
  stationId: 'shed-battery-bank',
  observedAt: new Date(now).toISOString(),
  source_kind: 'ess_host_bank_bms',
  individual_packs: false,
  unit: 1,
  map_id: 1,
  voltage_v: 52.45,
  soc_pct: 48,
  temperature_c: 22,
  current_a: -2.6,
  remaining_ah: 194.6,
  full_ah: 400,
  error_raw: 0,
  warning_raw: 0,
}
beforeEach(() => read.mockReset())
it('requires the confirmed bank source, numeric bounds and coherent capacities', () => {
  expect(propertyBatteryBankPayloadSchema.parse(payload)).toEqual(payload)
  expect(
    propertyBatteryBankPayloadSchema.parse({
      ...payload,
      soc_pct: 0,
      remaining_ah: 0,
    }).soc_pct,
  ).toBe(0)
  for (const change of [
    { soc_pct: 101 },
    { soc_pct: NaN },
    { soc_pct: '48' },
    { current_a: Infinity },
    { voltage_v: 0 },
    { temperature_c: 101 },
    { individual_packs: true },
    { source_kind: 'inverter' },
    { unit: 2 },
    { map_id: 2 },
    { remaining_ah: 500 },
    { full_ah: 0 },
    { error_raw: -1 },
    { warning_raw: 1.5 },
    { inverter_soc_pct: 100 },
  ])
    expect(
      propertyBatteryBankPayloadSchema.safeParse({ ...payload, ...change })
        .success,
    ).toBe(false)
})
it('ages by actual observation time and keeps BMS distinct from inverter SOC', async () => {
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
  expect(await loadPropertyBatteryBank(now + 60000)).toMatchObject({
    soc_pct: 48,
    soc_verified: true,
    fresh: true,
    individual_packs: false,
  })
  expect(await loadPropertyBatteryBank(now + 60001)).toMatchObject({
    fresh: false,
  })
  expect(await loadPropertyBatteryBank(now - 60001)).toMatchObject({
    fresh: false,
  })
  read.mockResolvedValue({ data: null, error: { message: 'offline' } })
  expect(await loadPropertyBatteryBank(now)).toBeNull()
})
