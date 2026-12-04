import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
  eq: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.guard }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ from: mocks.from, rpc: mocks.rpc }),
}))
import { GET, POST } from './route'
const request = () =>
  new NextRequest('https://example.test/api/field/fleet?scope=assigned')
beforeEach(() => {
  vi.resetAllMocks()
  mocks.guard.mockResolvedValue({ id: 'user', staff: { id: 'staff' } })
  mocks.rpc.mockResolvedValue({ error: null })
})
function prepare(vehicle: unknown, assets: unknown[] = []) {
  mocks.from.mockImplementation((table: string) => {
    const result = {
      data: table === 'fleet_dispatch_tracking' ? vehicle : assets,
      error: null,
    }
    const q = {
      select: vi.fn(() => q),
      eq: vi.fn((...args: unknown[]) => {
        mocks.eq(table, ...args)
        return q
      }),
      maybeSingle: vi.fn(async () => result),
      order: vi.fn(async () => result),
    }
    return q
  })
}
it('filters morning meters by the current vehicle, not the technician name', async () => {
  prepare(
    {
      tracker_id: 'van',
      fleet_trackers: { id: 'van', name: 'Van', enabled: true },
    },
    [
      {
        id: 'van-machine',
        name: 'Van Truckmount',
        meter_type: 'hours',
        current_meter: null,
      },
    ],
  )
  const response = await GET(request())
  const body = await response.json()
  expect(body.vehicle).toEqual({ id: 'van', name: 'Van' })
  expect(body.assets[0].name).toBe('Van Truckmount')
  expect(mocks.eq).toHaveBeenCalledWith(
    'fleet_assets',
    'vehicle_tracker_id',
    'van',
  )
  expect(mocks.eq).toHaveBeenCalledWith(
    'fleet_dispatch_tracking',
    'staff_user_id',
    'staff',
  )
})
it('does not fall back to all fleet meters when no vehicle is assigned', async () => {
  prepare(null)
  expect(await (await GET(request())).json()).toEqual({
    assets: [],
    vehicle: null,
  })
  expect(mocks.from).not.toHaveBeenCalledWith('fleet_assets')
})
it('rejects unauthenticated meter reads before accessing fleet records', async () => {
  mocks.guard.mockRejectedValue(new Error('Unauthorized'))
  expect((await GET(request())).status).toBe(401)
  expect(mocks.from).not.toHaveBeenCalled()
})
it('revalidates the captured vehicle at save time and never accepts stale assignments', async () => {
  const req = () =>
    new NextRequest('https://example.test/api/field/fleet', {
      method: 'POST',
      body: JSON.stringify({
        context: 'clock_in',
        vehicleTrackerId: 'van',
        assetId: 'machine',
        reading: 123,
      }),
    })
  expect(await (await POST(req())).json()).toEqual({ ok: true })
  expect(mocks.rpc).toHaveBeenCalledWith('log_assigned_vehicle_meter', {
    p_asset_id: 'machine',
    p_reading: 123,
    p_staff_user_id: 'staff',
    p_actor_user_id: 'user',
    p_tracker_id: 'van',
  })
  mocks.rpc.mockResolvedValue({ error: { code: '22023' } })
  expect((await POST(req())).status).toBe(409)
  expect(mocks.from).not.toHaveBeenCalled()
})
