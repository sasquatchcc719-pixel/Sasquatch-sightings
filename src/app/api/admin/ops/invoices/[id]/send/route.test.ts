// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { verifyInvoicePaymentToken } from '@/lib/payments/signed-payment-link'

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  assertAccess: vi.fn(),
  database: vi.fn(),
  email: vi.fn(),
  sms: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.database }))
vi.mock('@/lib/ops/tech-job-access', () => ({
  assertTechInvoiceAccess: mocks.assertAccess,
}))
vi.mock('@/lib/blacklist', () => ({ isBlacklisted: vi.fn() }))
vi.mock('@/lib/twilio', () => ({ sendCustomerSMSWithResult: mocks.sms }))
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mocks.email }
  },
}))

import { POST } from './route'

const context = { params: Promise.resolve({ id: 'invoice-fixture' }) }
const invoice = {
  invoice_number: 12345,
  status: 'draft',
  payment_status: 'unpaid',
  total: 348,
  ops_appointments: {
    id: 'job-fixture',
    ops_customers: {
      full_name: 'Test Customer',
      email: 'customer@example.test',
      email_opt_out: false,
      phone: null,
    },
  },
}

async function squareEmail(body: Record<string, unknown>) {
  const response = await POST(
    new NextRequest('https://example.test/api/invoices/invoice-fixture/send', {
      method: 'POST',
      body: JSON.stringify({ channel: 'email', type: 'square_payment_link', ...body }),
    }),
    context,
  )
  return { status: response.status, data: await response.json() }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('RESEND_API_KEY', 'test-resend')
  vi.stubEnv('PAYMENT_LINK_SIGNING_SECRET', 'test-payment-link-secret')
  mocks.access.mockResolvedValue({ role: 'tech', staff: { id: 'staff-a' } })
  mocks.database.mockReturnValue({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: async () => ({ data: structuredClone(invoice) }),
    }),
  })
  mocks.email.mockResolvedValue({ data: { id: 'email-fixture' } })
  invoice.total = 348
  invoice.payment_status = 'unpaid'
})

describe('Square payment link email', () => {
  it('previews the saved balance and sends a branded Square email after confirmation', async () => {
    const preview = await squareEmail({ preview: true })
    expect(preview.status).toBe(200)
    expect(preview.data.email_preview).toMatchObject({
      to: 'customer@example.test',
      subject: 'Sasquatch Carpet Cleaning | Payment for invoice #12345',
    })
    expect(preview.data.email_preview.html).toContain('Thank you for choosing Sasquatch Carpet Cleaning')
    expect(preview.data.email_preview.html).toContain('Pay $348.00 securely with Square')
    expect(mocks.email).not.toHaveBeenCalled()

    const review = preview.data.email_preview.review
    const sent = await squareEmail({ review })
    expect(sent).toEqual({
      status: 200,
      data: { email_delivery: { to: 'customer@example.test', id: 'email-fixture' } },
    })
    expect(mocks.assertAccess).toHaveBeenCalledTimes(2)
    expect(mocks.sms).not.toHaveBeenCalled()
    const [email, options] = mocks.email.mock.calls[0]
    expect(email.to).toBe('customer@example.test')
    expect(email.html).toContain('Pay $348.00 securely with Square')
    const token = email.html.match(/href="https?:\/\/[^"]+\/pay\/([^"]+)"/)?.[1]
    expect(token).toBeTruthy()
    expect(verifyInvoicePaymentToken(token!)).toMatchObject({
      invoiceId: 'invoice-fixture',
      provider: 'square',
    })
    await squareEmail({ review })
    expect(mocks.email).toHaveBeenLastCalledWith(email, options)
    expect(options.idempotencyKey).toMatch(/^square-payment-email-/)
  })

  it('requires a fresh review when the invoice balance changes', async () => {
    const preview = await squareEmail({ preview: true })
    invoice.total = 360
    expect((await squareEmail({ review: preview.data.email_preview.review })).status).toBe(409)
    expect(mocks.email).not.toHaveBeenCalled()
  })

  it('rejects paid invoices and reports email provider errors', async () => {
    invoice.payment_status = 'paid'
    expect((await squareEmail({ preview: true })).status).toBe(422)
    expect(mocks.email).not.toHaveBeenCalled()

    invoice.payment_status = 'unpaid'
    const preview = await squareEmail({ preview: true })
    mocks.email.mockResolvedValue({ error: { message: 'Provider rejected delivery' } })
    expect(await squareEmail({ review: preview.data.email_preview.review })).toEqual({
      status: 502,
      data: { error: 'Provider rejected delivery' },
    })
  })
})
