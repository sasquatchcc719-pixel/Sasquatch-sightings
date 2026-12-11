import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  load: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.authorize }))
vi.mock('@/supabase/server', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/ops/tech-performance', () => ({
  loadDavidHourlyWeeks: mocks.load,
}))

import { GET } from './route'

beforeEach(() => {
  vi.resetAllMocks()
})

it('requires owner or admin access before reading technician efficiency', async () => {
  mocks.authorize.mockRejectedValue(new Error('Not authorized'))
  expect((await GET()).status).toBe(401)
  expect(mocks.authorize).toHaveBeenCalledWith(['admin', 'owner'])
  expect(mocks.load).not.toHaveBeenCalled()
})

it('returns the aggregate history with private cache headers', async () => {
  const weeks = [{ startDate: '2026-12-06', revenuePerHour: 67 }]
  mocks.load.mockResolvedValue(weeks)
  const response = await GET()
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ weeks })
})
