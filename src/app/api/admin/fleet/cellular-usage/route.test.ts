import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireAnyRole: vi.fn(),
  readCellularUsage: vi.fn(),
  listCellularDevices: vi.fn(),
  from: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.requireAnyRole }))
vi.mock('@/lib/hologram-usage', () => ({
  readCellularUsage: mocks.readCellularUsage,
  listCellularDevices: mocks.listCellularDevices,
}))

vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ from: mocks.from }),
}))
import { GET } from './route'

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireAnyRole.mockResolvedValue({ role: 'owner' })
  mocks.readCellularUsage.mockResolvedValue({
    usedBytes: 100_030_000,
    limitBytes: 1_000_000_000,
  })
})

it('returns carrier usage to operations roles without caching it', async () => {
  const response = await GET()
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(mocks.requireAnyRole).toHaveBeenCalledWith([
    'admin',
    'owner',
    'dispatcher',
  ])
  expect(await response.json()).toMatchObject({ usedBytes: 100_030_000 })
})

it('does not call Hologram for an unauthorized request', async () => {
  mocks.requireAnyRole.mockRejectedValue(new Error('Unauthorized'))
  expect((await GET()).status).toBe(401)
  expect(mocks.readCellularUsage).not.toHaveBeenCalled()
})

it('does not expose provider errors', async () => {
  mocks.readCellularUsage.mockRejectedValue(new Error('secret provider body'))
  const response = await GET()
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({
    error: 'Cellular usage is unavailable',
  })
})

it('keeps each vehicle’s carrier percentage separate and leaves unknown SIMs unlinked', async () => {
  const q = {
    select: () => q,
    eq: () => q,
    order: async () => ({
      data: [
        { id: 'box', name: 'Box Truck', hologram_device_id: '6874649' },
        { id: 'van', name: 'Van', hologram_device_id: null },
      ],
      error: null,
    }),
  }
  mocks.from.mockReturnValue(q)
  mocks.listCellularDevices.mockResolvedValue([
    { id: '6874649', name: 'Box Truck' },
    { id: 'second', name: 'Other SIM' },
  ])
  mocks.readCellularUsage.mockResolvedValue({
    percentUsed: 0.3,
    status: 'active',
  })
  const response = await GET(
    new NextRequest('https://example.test/api?scope=vehicles'),
  )
  const body = await response.json()
  expect(body.vehicles).toEqual([
    expect.objectContaining({ trackerId: 'box', percentUsed: 0.3 }),
    expect.objectContaining({
      trackerId: 'van',
      percentUsed: null,
      status: 'not_linked',
    }),
  ])
  expect(mocks.readCellularUsage).toHaveBeenCalledWith('6874649')
  expect(body.unlinkedDevices).toEqual([{ id: 'second', name: 'Other SIM' }])
})
