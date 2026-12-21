// @vitest-environment node
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { POST } from './route'
const f = vi.hoisted(() => ({ insert: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/auth', () => ({
  requireAnyRole: async () => ({ staff: { id: 'tech', display_name: 'Test' } }),
}))
vi.mock('sharp', () => ({
  default: () => ({
    rotate() {
      return this
    },
    resize() {
      return this
    },
    jpeg() {
      return this
    },
    toBuffer: async () => Buffer.from('photo'),
  }),
}))
vi.mock('@/lib/ops/tech-receipts', () => ({
  getQuickbooksReceiptEmail: async () => 'inbox@example.com',
  emailReceiptToQuickbooks: f.send,
}))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        upload: async () => ({}),
        getPublicUrl: () => ({ data: { publicUrl: 'test' } }),
      }),
    },
    from: () => ({
      insert: f.insert,
      update: () => ({ eq: async () => ({}) }),
    }),
  }),
}))
function req(payment: string, amount: string, category?: string) {
  const body = new FormData()
  body.set('image', new Blob(['test']), 'test.jpg')
  body.set('payment', payment)
  body.set('amount', amount)
  if (category) body.set('category', category)
  return new NextRequest('https://example.com/api/tech/receipts', {
    method: 'POST',
    body,
  })
}
it.each([
  ['credit', 'Paid by business credit card 7658'],
  ['debit', 'Paid by business debit card 8641'],
  ['unknown', 'Check payment method'],
])(
  'carries %s through save and forwarding without assuming fuel',
  async (method, note) => {
    f.insert.mockReturnValue({
      select: () => ({ single: async () => ({ data: { id: 'receipt' } }) }),
    })
    f.send.mockResolvedValue({ ok: true })
    const response = await POST(req(method, '36.21'))
    expect(response.status).toBe(201)
    const expected = expect.objectContaining({
      category: 'other',
      amount: 36.21,
      note,
    })
    expect(f.insert).toHaveBeenCalledWith(expected)
    expect(f.send).toHaveBeenLastCalledWith(expected)
  },
)
it.each(['-22.50', '12.34.56', '36.212'])(
  'rejects malformed amounts like %s before forwarding',
  async (amount) => {
    f.send.mockClear()
    expect((await POST(req('credit', amount, 'gas'))).status).toBe(400)
    expect(f.send).not.toHaveBeenCalled()
  },
)
