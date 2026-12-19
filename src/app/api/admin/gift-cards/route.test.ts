// @vitest-environment node

import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getUserWithRole: vi.fn(),
  upsert: vi.fn(),
  lookupSquareGiftCard: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ getUserWithRole: mocks.getUserWithRole }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ from: () => ({ upsert: mocks.upsert }) }),
}))
vi.mock('@/lib/payments/square', () => ({
  lookupSquareGiftCard: mocks.lookupSquareGiftCard,
}))

import { POST, PUT } from './route'

function request(method: string, body: object) {
  return new NextRequest('https://sightings.example/api/admin/gift-cards', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('gift card operations', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getUserWithRole.mockResolvedValue({ role: 'owner' })
    mocks.upsert.mockResolvedValue({ error: null })
  })

  it.each(['squareup.com', 'app.squareup.com'])(
    'lets the owner save and remove a hosted order link on %s',
    async (host) => {
      const url = `https://${host}/gift/ABC-123/order`
      expect((await PUT(request('PUT', { url }))).status).toBe(200)
      expect(mocks.upsert).toHaveBeenLastCalledWith(
        expect.objectContaining({
          key: 'square_gift_card_order_url',
          value: { url },
        }),
      )
      expect((await PUT(request('PUT', { url: '' }))).status).toBe(200)
      expect(mocks.upsert).toHaveBeenLastCalledWith(
        expect.objectContaining({
          value: { url: null },
        }),
      )
    },
  )

  it('rejects non-checkout URLs and blocks dispatcher writes to settings', async () => {
    expect(
      (
        await PUT(
          request('PUT', { url: 'https://squareup.com.example/gift/a/order' }),
        )
      ).status,
    ).toBe(400)
    mocks.getUserWithRole.mockResolvedValue({ role: 'dispatcher' })
    expect(
      (await PUT(request('PUT', { url: 'https://squareup.com/gift/a/order' })))
        .status,
    ).toBe(403)
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('checks a card privately for staff and blocks visitors', async () => {
    mocks.getUserWithRole.mockResolvedValue({ role: null })
    expect(
      (await POST(request('POST', { number: '7783 3200 0200 0000' }))).status,
    ).toBe(403)
    expect(mocks.lookupSquareGiftCard).not.toHaveBeenCalled()
    mocks.getUserWithRole.mockResolvedValue({ role: 'dispatcher' })
    mocks.lookupSquareGiftCard.mockResolvedValue({
      balanceCents: 2500,
      state: 'ACTIVE',
      lastFour: '0000',
    })
    const response = await POST(
      request('POST', { number: '7783 3200 0200 0000' }),
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({
      balanceCents: 2500,
      state: 'ACTIVE',
      lastFour: '0000',
    })
    expect(mocks.lookupSquareGiftCard).toHaveBeenCalledWith('7783320002000000')
  })
})
