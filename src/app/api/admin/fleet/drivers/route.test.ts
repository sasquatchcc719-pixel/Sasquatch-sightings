import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.guard }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}))
import { GET, PATCH } from './route'
const trackerId = '00000000-0000-4000-8000-000000000001'
const staffUserId = '00000000-0000-4000-8000-000000000002'
function request(body: unknown) {
  return new NextRequest('https://example.test/api/admin/fleet/drivers', {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.guard.mockResolvedValue({})
  mocks.rpc.mockResolvedValue({ error: null })
})
it('rejects unauthorized reads and changes before accessing private data', async () => {
  mocks.guard.mockRejectedValue(new Error('Unauthorized'))
  expect((await GET()).status).toBe(401)
  expect((await PATCH(request({ trackerId, staffUserId }))).status).toBe(401)
  expect(mocks.rpc).not.toHaveBeenCalled()
  expect(mocks.from).not.toHaveBeenCalled()
})
it('validates IDs and rejects extra writable fields', async () => {
  for (const body of [
    { trackerId: 'bad', staffUserId },
    { trackerId, staffUserId, token_hash: 'x' },
    { trackerId },
  ])
    expect((await PATCH(request(body))).status).toBe(400)
  expect(mocks.rpc).not.toHaveBeenCalled()
})
it('changes drivers through one atomic server-only function', async () => {
  const response = await PATCH(request({ trackerId, staffUserId }))
  expect(await response.json()).toEqual({ ok: true })
  expect(mocks.rpc).toHaveBeenCalledWith('set_fleet_vehicle_driver_day', {
    p_date: expect.any(String),
    p_tracker_id: trackerId,
    p_staff_user_id: staffUserId,
    p_base_tracker_id: null,
  })
  expect(mocks.guard).toHaveBeenCalledWith(['owner', 'admin', 'dispatcher'])
})
it('can mark a vehicle not in use without disabling telemetry', async () => {
  expect((await PATCH(request({ trackerId, staffUserId: null }))).status).toBe(
    200,
  )
  expect(mocks.rpc).toHaveBeenCalledWith('set_fleet_vehicle_driver_day', {
    p_date: expect.any(String),
    p_tracker_id: trackerId,
    p_staff_user_id: null,
    p_base_tracker_id: null,
  })
  expect(mocks.from).not.toHaveBeenCalled()
})
it('does not report success for inactive staff or database errors', async () => {
  mocks.rpc.mockResolvedValue({ error: { code: '22023' } })
  expect((await PATCH(request({ trackerId, staffUserId }))).status).toBe(400)
  mocks.rpc.mockResolvedValue({
    error: { code: 'XX000', message: 'private database details' },
  })
  const response = await PATCH(request({ trackerId, staffUserId }))
  expect(response.status).toBe(503)
  expect(JSON.stringify(await response.json())).not.toContain(
    'private database details',
  )
})
it('returns active staff and assignment labels without private coordinates or tokens', async () => {
  const selections: string[] = []
  mocks.from.mockImplementation((table: string) => {
    const result = {
      data:
        table === 'staff_users'
          ? [{ id: staffUserId, display_name: 'David' }]
          : [
              {
                tracker_id: trackerId,
                staff_user_id: staffUserId,
                base_label: 'Home',
                enabled_at: '2026-12-04T19:00:00Z',
              },
            ],
      error: null,
    }
    const q = {
      select: (columns: string) => {
        selections.push(columns)
        return q
      },
      eq: () => q,
      gte: () => q,
      lte: () => q,
      order: () => Promise.resolve(result),
      then: (resolve: (r: unknown) => unknown) =>
        Promise.resolve(result).then(resolve),
    }
    return q
  })
  const response = await GET()
  const body = await response.json()
  expect(body.staff[0].display_name).toBe('David')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(selections.join()).not.toMatch(/token_hash|latitude|longitude|\*/)
})

it('saves the requested future date rather than changing the current day', async () => {
  expect(
    (await PATCH(request({ date: '2027-03-15', trackerId, staffUserId })))
      .status,
  ).toBe(200)
  expect(mocks.rpc).toHaveBeenCalledWith(
    'set_fleet_vehicle_driver_day',
    expect.objectContaining({ p_date: '2027-03-15' }),
  )
  expect(
    (await PATCH(request({ date: '2027-02-30', trackerId, staffUserId })))
      .status,
  ).toBe(400)
})
