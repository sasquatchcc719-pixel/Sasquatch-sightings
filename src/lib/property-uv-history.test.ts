// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/supabase/server', () => ({ createAdminClient: () => ({ rpc }) }))
import { loadPropertyUvHistory } from './property-uv-history'
const now = Date.parse('2026-12-20T23:00:00Z')
const result = {
  range: 'week',
  sample_period: 'hour',
  archive_started_at: '2026-12-18T23:00:00Z',
  points: [{ observed_at: '2026-12-20T22:55:14Z', uv_index: 0 }],
}
beforeEach(() => rpc.mockReset())
it('returns actual peak timestamps and numeric zero through the bounded range query', async () => {
  rpc.mockReturnValue({
    abortSignal: vi.fn().mockResolvedValue({ data: result, error: null }),
  })
  expect(await loadPropertyUvHistory('week', now)).toEqual(result)
  expect(rpc).toHaveBeenCalledWith('read_property_uv_history', {
    p_range: 'week',
    p_now: new Date(now).toISOString(),
  })
})
it('reports failed or malformed archive results without fabricating points', async () => {
  for (const data of [
    { ...result, points: [{ observed_at: 'bad', uv_index: 0 }] },
    {
      ...result,
      points: [{ observed_at: result.points[0].observed_at, uv_index: 31 }],
    },
    { ...result, range: 'year' },
    { ...result, private: 'exclude' },
    null,
  ]) {
    rpc.mockReturnValue({
      abortSignal: vi.fn().mockResolvedValue({ data, error: null }),
    })
    await expect(loadPropertyUvHistory('week', now)).rejects.toThrow(
      'UV history unavailable',
    )
  }
  rpc.mockReturnValue({
    abortSignal: vi
      .fn()
      .mockResolvedValue({ data: result, error: { message: 'offline' } }),
  })
  await expect(loadPropertyUvHistory('week', now)).rejects.toThrow(
    'UV history unavailable',
  )
})
