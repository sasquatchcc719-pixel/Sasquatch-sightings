// @vitest-environment node

import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  retrieveSquareOrder: vi.fn(),
  verifySquareGiftCardOrder: vi.fn(),
  ensureInvoiceQuickBooksSyncJob: vi.fn(),
}))

vi.mock('@/supabase/server', () => ({
  createAdminClient: mocks.createAdminClient,
}))
vi.mock('@/lib/payments/restoration-webhook', () => ({
  handleRestorationFinalPayment: async () => ({ outcome: 'unmatched' }),
}))
vi.mock('@/lib/payments/square', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/square')>()),
  retrieveSquareOrder: mocks.retrieveSquareOrder,
  verifySquareGiftCardOrder: mocks.verifySquareGiftCardOrder,
}))
vi.mock('@/lib/ops/quickbooks-sync-jobs', () => ({
  ensureInvoiceQuickBooksSyncJob: mocks.ensureInvoiceQuickBooksSyncJob,
}))
vi.mock('@/lib/telegram', () => ({
  sendTelegramNotification: async () => true,
}))

import { POST } from './route'

const webhook = 'https://sightings.example/api/webhooks/square'
const signatureKey = 'local-test-signature'
const saleNote = 'Sightings Gift Card Invoice #123'

function event(paymentId: string, amount: number) {
  const body = JSON.stringify({
    type: 'payment.updated',
    event_id: `event-${paymentId}`,
    data: {
      object: {
        payment: {
          id: paymentId,
          order_id: 'square-order',
          status: 'COMPLETED',
          amount_money: { amount, currency: 'USD' },
        },
      },
    },
  })
  const signature = createHmac('sha256', signatureKey)
    .update(webhook + body)
    .digest('base64')
  return new NextRequest(webhook, {
    method: 'POST',
    headers: { 'x-square-hmacsha256-signature': signature },
    body,
  })
}

function invoiceDatabase() {
  const updates: Record<string, unknown>[] = []
  const invoice = {
    id: 'invoice',
    invoice_number: 123,
    total: 240,
    status: 'sent',
    payment_status: 'unpaid',
    square_payment_id: null,
    ops_appointments: { id: 'job' },
  }

  const supabase = {
    from: () => {
      let patch: Record<string, unknown> | null = null
      let orderMatch = false
      const query = {
        select: () => query,
        eq: (field: string) => {
          if (field === 'square_order_id') orderMatch = true
          return query
        },
        is: () => query,
        lt: () => query,
        update: (values: Record<string, unknown>) => {
          patch = values
          updates.push(values)
          return query
        },
        maybeSingle: async () => ({
          data: patch ? { id: 'invoice' } : orderMatch ? null : invoice,
          error: null,
        }),
      }
      return query
    },
  }
  mocks.createAdminClient.mockReturnValue(supabase)
  return updates
}

describe('Square gift card invoice confirmation', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('SQUARE_WEBHOOK_SIGNATURE_KEY', signatureKey)
    vi.stubEnv('SQUARE_WEBHOOK_NOTIFICATION_URL', webhook)
    vi.stubEnv('SQUARE_PAYMENT_PUSH_RECIPIENT_IDS', '')
    mocks.retrieveSquareOrder.mockResolvedValue({
      id: 'square-order',
      line_items: [{ note: saleNote }],
    })
  })

  afterEach(() => vi.unstubAllEnvs())

  it('records the confirmed invoice total across both tenders', async () => {
    const updates = invoiceDatabase()
    mocks.verifySquareGiftCardOrder.mockResolvedValue({
      paymentId: 'gift-tender',
      amountCents: 24000,
    })

    expect((await POST(event('credit-tender', 4000))).status).toBe(200)
    expect(mocks.verifySquareGiftCardOrder).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'square-order' }),
      'credit-tender',
      24000,
    )
    expect(updates[0]).toMatchObject({
      status: 'paid',
      square_paid_cents: 24000,
      square_payment_id: 'gift-tender',
    })
    expect(mocks.ensureInvoiceQuickBooksSyncJob).toHaveBeenCalled()
  })

  it('keeps an invoice unpaid when the sale could not be verified', async () => {
    const updates = invoiceDatabase()
    mocks.verifySquareGiftCardOrder.mockResolvedValue(null)
    const result = await POST(event('gift-tender', 20000))
    expect(await result.json()).toMatchObject({
      ignored: 'gift_card_payment_unconfirmed',
    })
    expect(updates).toEqual([])
  })

  it('never treats a gift card purchase as payment on a service invoice', async () => {
    const updates = invoiceDatabase()
    mocks.retrieveSquareOrder.mockResolvedValue({
      id: 'square-order',
      line_items: [{ item_type: 'GIFT_CARD', note: saleNote }],
    })
    const result = await POST(event('purchase', 24000))
    expect(await result.json()).toMatchObject({ ignored: 'gift_card_purchase' })
    expect(updates).toEqual([])
  })
})
