// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/server', () => ({ createAdminClient: () => ({ rpc }) }))
import { loadPropertyBatteryHistory } from './property-battery-history'
const now = Date.now()
const result = {
  hours: 24,
  sample_minutes: 1,
  archive_started_at: new Date(now - 60000).toISOString(),
  points: [
    {
      observed_at: new Date(now - 60000).toISOString(),
      soc_pct: 0,
      current_a: -2.6,
      voltage_v: 52.4,
      temperature_c: 22,
    },
  ],
}
beforeEach(() => rpc.mockReset())
it('keeps zero SOC and signed current from real saved observations', async () => {
  rpc.mockReturnValue({
    abortSignal: vi.fn().mockResolvedValue({ data: result, error: null }),
  })
  expect(await loadPropertyBatteryHistory(24, now)).toEqual(result)
  expect(rpc).toHaveBeenCalledWith('read_property_battery_bank_history', {
    p_hours: 24,
    p_now: new Date(now).toISOString(),
  })
})
it('rejects errors, unbounded responses and invalid archive values', async () => {
  for (const data of [
    null,
    { ...result, hours: 720 },
    { ...result, sample_minutes: 0 },
    { ...result, points: [{ ...result.points[0], soc_pct: 101 }] },
    { ...result, points: [{ ...result.points[0], observed_at: 'bad' }] },
  ]) {
    rpc.mockReturnValue({
      abortSignal: vi.fn().mockResolvedValue({ data, error: null }),
    })
    await expect(loadPropertyBatteryHistory(24, now)).rejects.toThrow(
      'Battery history unavailable',
    )
  }
  rpc.mockReturnValue({
    abortSignal: vi
      .fn()
      .mockResolvedValue({ data: result, error: { message: 'unavailable' } }),
  })
  await expect(loadPropertyBatteryHistory(24, now)).rejects.toThrow(
    'Battery history unavailable',
  )
})
