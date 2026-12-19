import { invoiceNumberFromSquareGiftNote } from './square-gift-note'

export function formatSquareAmount(
  amount: number | string | null | undefined,
): string | null {
  const numericAmount = Number(amount)
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) return null
  return numericAmount.toFixed(2)
}

function squareApiBaseUrl(): string {
  return process.env.SQUARE_ENVIRONMENT === 'sandbox'
    ? 'https://connect.squareupsandbox.com'
    : 'https://connect.squareup.com'
}

export type SquareOrderLike = {
  id?: string
  state?: string
  location_id?: string
  tenders?: { id?: string; payment_id?: string }[]
  customer_note?: unknown
  line_items?: unknown
  reference_id?: unknown
}

function invoiceNumberFromText(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const match = value.match(/\binvoice\s*#\s*(\d+)\b/i)
  if (!match) return null
  const invoiceNumber = Number(match[1])
  return Number.isSafeInteger(invoiceNumber) && invoiceNumber > 0
    ? invoiceNumber
    : null
}

/**
 * Square POS orders created by Sightings carry `Invoice #12345` in a line-item
 * note. Hosted checkout orders put the same reference in the item name. Keep
 * the parser deliberately strict so an unrelated Square sale cannot be matched
 * to an operations invoice by amount alone.
 */
export function extractSquareOrderInvoiceNumber(order: unknown): number | null {
  if (!order || typeof order !== 'object') return null
  const record = order as SquareOrderLike
  if (isSquareGiftCardPurchase(record)) return null
  const direct =
    invoiceNumberFromText(record.reference_id) ||
    invoiceNumberFromText(record.customer_note)
  if (direct) return direct

  if (!Array.isArray(record.line_items)) return null
  for (const value of record.line_items) {
    if (!value || typeof value !== 'object') continue
    const item = value as { name?: unknown; note?: unknown }
    const invoiceNumber =
      invoiceNumberFromText(item.note) || invoiceNumberFromText(item.name)
    if (invoiceNumber) return invoiceNumber
  }
  return null
}

async function squareRead(path: string, body?: object) {
  const accessToken = process.env.SQUARE_ACCESS_TOKEN
  if (!accessToken) throw new Error('Square API access is not configured.')

  const response = await fetch(`${squareApiBaseUrl()}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Square-Version': '2025-04-16',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Square could not verify the request.')
  return response.json()
}

export function isSquareGiftCardPurchase(order: SquareOrderLike): boolean {
  return (
    Array.isArray(order.line_items) &&
    order.line_items.some((item) => item?.item_type === 'GIFT_CARD')
  )
}

export function extractSquareGiftInvoiceNumber(
  order: SquareOrderLike,
): number | null {
  const notes = [order.customer_note, order.reference_id]
  if (Array.isArray(order.line_items)) {
    notes.push(...order.line_items.map((item) => item?.note))
  }
  for (const note of notes) {
    const invoiceNumber = invoiceNumberFromSquareGiftNote(note)
    if (invoiceNumber) return invoiceNumber
  }
  return null
}

export async function retrieveSquareOrder(
  orderId: string,
): Promise<SquareOrderLike | null> {
  const result = await squareRead(`/v2/orders/${encodeURIComponent(orderId)}`)
  return result?.order ?? null
}

export async function lookupSquareGiftCard(number: string) {
  const result = await squareRead('/v2/gift-cards/from-gan', { gan: number })
  const card = result?.gift_card
  if (!card) return null
  const balanceCents = card.balance_money?.amount
  if (
    !Number.isSafeInteger(balanceCents) ||
    balanceCents < 0 ||
    card.balance_money.currency !== 'USD' ||
    typeof card.state !== 'string'
  ) {
    throw new Error('Square did not return a usable gift card balance.')
  }
  return {
    balanceCents,
    state: card.state as string,
    lastFour: number.slice(-4),
  }
}

export async function verifySquareGiftCardOrder(
  order: SquareOrderLike,
  reportedPaymentId: string,
  invoiceCents: number,
) {
  const locationId = process.env.SQUARE_LOCATION_ID
  if (
    !locationId ||
    order.location_id !== locationId ||
    isSquareGiftCardPurchase(order) ||
    !order.id
  )
    return null

  // Square's payment webhook can arrive before the split order closes.
  if (order.state === 'OPEN') throw new Error('The Square order is still open.')
  if (order.state !== 'COMPLETED' || !Array.isArray(order.tenders)) return null

  const paymentIds = order.tenders
    .map((tender) => tender.payment_id || tender.id || '')
    .sort()
  if (
    paymentIds.length > 10 ||
    !paymentIds.includes(reportedPaymentId) ||
    paymentIds.includes('') ||
    new Set(paymentIds).size !== paymentIds.length
  )
    return null

  const payments = await Promise.all(
    paymentIds.map(async (id) => {
      const result = await squareRead(`/v2/payments/${encodeURIComponent(id)}`)
      const payment = result?.payment
      if (!payment || payment.status === 'APPROVED') {
        throw new Error('A Square payment is still being confirmed.')
      }
      if (
        payment.id !== id ||
        payment.order_id !== order.id ||
        payment.location_id !== locationId ||
        payment.status !== 'COMPLETED' ||
        !['CARD', 'CASH'].includes(payment.source_type) ||
        payment.amount_money?.currency !== 'USD' ||
        !Number.isSafeInteger(payment.amount_money.amount) ||
        payment.amount_money.amount <= 0 ||
        Number(payment.refunded_money?.amount ?? 0) !== 0
      )
        return null

      return {
        id,
        amount: payment.amount_money.amount as number,
        gift: payment.card_details?.card?.card_brand === 'SQUARE_GIFT_CARD',
      }
    }),
  )

  if (payments.some((payment) => !payment)) return null
  const firstGift = payments.find((payment) => payment?.gift)
  const amountCents = payments.reduce(
    (total, payment) => total + (payment?.amount ?? 0),
    0,
  )
  if (!firstGift || amountCents !== invoiceCents) return null
  return { paymentId: firstGift.id, amountCents }
}

export type SquarePaymentLink = {
  id: string
  orderId: string
  url: string
}

export async function createSquarePaymentLink(params: {
  invoiceId: string
  invoiceNumber: number | string
  amount: number
  customerName: string
  description?: string | null
  idempotencyKey?: string
}): Promise<SquarePaymentLink> {
  const accessToken = process.env.SQUARE_ACCESS_TOKEN
  const locationId = process.env.SQUARE_LOCATION_ID

  if (!accessToken || !locationId) {
    throw new Error('Square payment links are not configured.')
  }

  const cents = Math.round(Number(params.amount) * 100)
  if (!Number.isFinite(cents) || cents <= 0) {
    throw new Error('Invoice total must be greater than zero.')
  }
  const invoiceReference = `Invoice #${String(params.invoiceNumber).trim()}`

  const response = await fetch(
    `${squareApiBaseUrl()}/v2/online-checkout/payment-links`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Square-Version': '2025-04-16',
      },
      body: JSON.stringify({
        idempotency_key:
          params.idempotencyKey ?? `ops-invoice-${params.invoiceId}-${cents}`,
        quick_pay: {
          name: `Sasquatch ${invoiceReference} - ${params.customerName}`,
          price_money: {
            amount: cents,
            currency: 'USD',
          },
          location_id: locationId,
        },
        checkout_options: {
          ask_for_shipping_address: false,
        },
        description:
          [invoiceReference, params.description].filter(Boolean).join(' - ') ||
          `Sasquatch Carpet Cleaning ${invoiceReference}`,
        pre_populated_data: {
          buyer_note: `Sasquatch Carpet Cleaning ${invoiceReference}`,
        },
      }),
    },
  )

  const result = await response.json().catch(() => null)
  if (!response.ok) {
    const detail =
      result?.errors?.[0]?.detail ||
      result?.errors?.[0]?.code ||
      'Square could not create a payment link.'
    throw new Error(detail)
  }

  const paymentLink = result?.payment_link
  if (!paymentLink?.id || !paymentLink?.order_id || !paymentLink?.url) {
    throw new Error('Square did not return a complete payment link.')
  }
  return {
    id: paymentLink.id,
    orderId: paymentLink.order_id,
    url: paymentLink.url,
  }
}
