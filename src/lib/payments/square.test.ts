import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSquarePaymentLink,
  extractSquareOrderInvoiceNumber,
  lookupSquareGiftCard,
  retrieveSquareOrder,
  verifySquareGiftCardOrder,
} from './square'

describe('Square order invoice correlation', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('extracts invoice numbers from POS notes and hosted-checkout names', () => {
    expect(
      extractSquareOrderInvoiceNumber({
        line_items: [{ note: 'Invoice #18826' }],
      }),
    ).toBe(18826)
    expect(
      extractSquareOrderInvoiceNumber({
        line_items: [{ name: 'Sasquatch Invoice #18755 - Customer' }],
      }),
    ).toBe(18755)
  })

  it('refuses to infer an invoice from unrelated order text', () => {
    expect(
      extractSquareOrderInvoiceNumber({
        line_items: [{ name: 'Carpet cleaning', note: '$203 job' }],
      }),
    ).toBeNull()
  })

  it('ignores an invoice number on a gift card purchase', () => {
    expect(
      extractSquareOrderInvoiceNumber({
        customer_note: 'Invoice #18826',
        line_items: [{ item_type: 'GIFT_CARD' }],
      }),
    ).toBeNull()
  })

  it('retrieves a Square order by its encoded ID', async () => {
    vi.stubEnv('SQUARE_ACCESS_TOKEN', 'test-token')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            order: { line_items: [{ note: 'Invoice #18826' }] },
          }),
          { status: 200 },
        ),
      ),
    )

    await expect(retrieveSquareOrder('order/id')).resolves.toEqual({
      line_items: [{ note: 'Invoice #18826' }],
    })
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/orders/order%2Fid')
  })
})

describe('createSquarePaymentLink', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('includes the human invoice number throughout the Square request', async () => {
    vi.stubEnv('SQUARE_ACCESS_TOKEN', 'test-token')
    vi.stubEnv('SQUARE_LOCATION_ID', 'test-location')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            payment_link: {
              id: 'square-link-id',
              order_id: 'square-order-id',
              url: 'https://square.link/u/example',
            },
          }),
          { status: 200 },
        ),
      ),
    )

    const paymentLink = await createSquarePaymentLink({
      invoiceId: 'internal-invoice-uuid',
      invoiceNumber: 18209,
      amount: 675,
      customerName: 'Tamara Jarka',
      description: '18380 Academy Circle',
    })

    const fetchMock = vi.mocked(fetch)
    const request = fetchMock.mock.calls[0]
    const body = JSON.parse(String(request[1]?.body))

    expect(body.quick_pay.name).toContain('Invoice #18209')
    expect(body.description).toContain('Invoice #18209')
    expect(body.pre_populated_data.buyer_note).toContain('Invoice #18209')
    expect(body.idempotency_key).toContain('internal-invoice-uuid')
    expect(paymentLink).toEqual({
      id: 'square-link-id',
      orderId: 'square-order-id',
      url: 'https://square.link/u/example',
    })
  })
})

describe('Square gift cards', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('returns only the masked card and balance to the caller', async () => {
    vi.stubEnv('SQUARE_ACCESS_TOKEN', 'test-token')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          gift_card: {
            gan: '7783320002000000',
            id: 'gift-id',
            state: 'ACTIVE',
            balance_money: { currency: 'USD', amount: 2500 },
          },
        }),
      ),
    )

    await expect(lookupSquareGiftCard('7783320002000000')).resolves.toEqual({
      lastFour: '0000',
      state: 'ACTIVE',
      balanceCents: 2500,
    })
  })

  it('verifies both completed tenders for an invoice and gives every event the same payment ID', async () => {
    vi.stubEnv('SQUARE_ACCESS_TOKEN', 'test-token')
    vi.stubEnv('SQUARE_LOCATION_ID', 'location')
    const order = {
      id: 'order',
      state: 'COMPLETED',
      location_id: 'location',
      tenders: [{ payment_id: 'visa' }, { payment_id: 'gift' }],
    }

    let refunded = 0
    const fetchSquare = vi.fn(async (url: string) => {
      const id = url.split('/').at(-1)
      return Response.json({
        payment: {
          id,
          order_id: order.id,
          location_id: 'location',
          status: 'COMPLETED',
          source_type: 'CARD',
          amount_money: {
            currency: 'USD',
            amount: id === 'gift' ? 20000 : 4000,
          },
          refunded_money: { amount: refunded },
          card_details: {
            card: { card_brand: id === 'gift' ? 'SQUARE_GIFT_CARD' : 'VISA' },
          },
        },
      })
    })
    vi.stubGlobal('fetch', fetchSquare)

    await expect(
      verifySquareGiftCardOrder(order, 'visa', 24000),
    ).resolves.toEqual({
      paymentId: 'gift',
      amountCents: 24000,
    })
    await expect(
      verifySquareGiftCardOrder(order, 'gift', 24000),
    ).resolves.toEqual({
      paymentId: 'gift',
      amountCents: 24000,
    })
    await expect(
      verifySquareGiftCardOrder(order, 'unrelated', 24000),
    ).resolves.toBeNull()
    await expect(
      verifySquareGiftCardOrder(order, 'gift', 25000),
    ).resolves.toBeNull()
    await expect(
      verifySquareGiftCardOrder({ ...order, state: 'OPEN' }, 'gift', 24000),
    ).rejects.toThrow('still open')
    refunded = 10
    await expect(
      verifySquareGiftCardOrder(order, 'gift', 24000),
    ).resolves.toBeNull()
  })
})
