import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { sortLineItems } from './line-item-order'
import {
  getServicePhoto,
  invoicePhotoService,
  type InvoiceServiceLinks,
} from './service-photos'
import { generateInvoicePDF } from './pdf/generate'
import { isDeliverableCustomerEmail } from './email'
import {
  INVOICE_CHECK_PAYEE,
  INVOICE_MAILING_ADDRESS,
} from './invoice-remittance'

export const invoiceEmailSelect = `
        id,
        invoice_number,
        status,
        payment_status,
        total,
        subtotal,
        discount_amount,
        discount_metadata,
        percentage_discount_amount,
        quickbooks_invoice_id,
        ops_appointments (
          id,
          appointment_date,
          restoration_project_id,
          ops_recurring_templates (invoice_mode),
          ops_customers!ops_appointments_customer_id_fkey (
            full_name,
            business_name,
            email,
            phone,
            email_opt_out,
            billing_mode
          ),
          ops_service_addresses (
            street_1,
            city,
            state,
            zip_code
          )
        ),
        ops_invoice_line_items (
          id, sort_order, created_at,
          description,
          quantity,
          unit_price,
          line_total,
          excluded_at,
          service_catalog_items(name, slug, category), ops_appointment_line_items(service_catalog_items(name, slug, category))
        )
      `

export function invoiceDiscountLabel(metadata: unknown): string {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return 'Discount'
  }
  const promo = (metadata as Record<string, unknown>).promo
  if (!promo || typeof promo !== 'object' || Array.isArray(promo)) {
    return 'Discount'
  }
  const code = String((promo as Record<string, unknown>).code || '').trim()
  if (!code) return 'Discount'
  return code === 'TF35' ? 'TF35 · Tomorrow Fill offer' : `Promo · ${code}`
}

function buildPhotoGrid(photoUrls: string[]): string {
  if (photoUrls.length === 0) return ''
  const cells = photoUrls
    .slice(0, 6)
    .map(
      (url) =>
        `<td style="padding:4px;"><img src="${url}" width="160" height="160" style="border-radius:8px;object-fit:cover;display:block;" /></td>`,
    )
    .join('')
  return `
  <div style="margin-top:24px;">
    <p style="margin:0 0 10px;font-size:13px;font-weight:600;color:#374151;">Job Photos</p>
    <table style="border-collapse:collapse;"><tr>${cells}</tr></table>
  </div>`
}

export function buildInvoiceEmailHtml(
  customerName: string,
  address: string,
  serviceDate: string,
  lineItems: Array<
    {
      description: string
      quantity: number
      unit_price: number
      line_total: number
    } & InvoiceServiceLinks
  >,
  subtotal: number,
  discountAmount: number,
  discountLabel: string,
  total: number,
  venmoUrl: string,
  photoUrls: string[] = [],
  mode: 'invoice' | 'receipt' = 'invoice',
): string {
  const itemRows = lineItems
    .map((item) => {
      const photo = getServicePhoto(invoicePhotoService(item))
      const image = photo
        ? `<img src="https://sightings.sasquatchcarpet.com${photo.src}" alt="${photo.alt}" width="40" height="40" style="width:40px;height:40px;object-fit:${photo.contain ? 'contain' : 'cover'};border-radius:4px;vertical-align:middle;margin-right:8px;" />`
        : ''
      return `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">${image}${item.description}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:center;">${item.quantity}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">$${Number(item.unit_price).toFixed(2)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;text-align:right;">$${Number(item.line_total).toFixed(2)}</td>
        </tr>`
    })
    .join('')

  const isReceipt = mode === 'receipt'
  const title = isReceipt ? 'Receipt' : 'Invoice'
  const intro = isReceipt
    ? 'Thank you for your payment. Here is your itemized receipt.'
    : "Thank you for choosing Sasquatch Carpet Cleaning. Here's your invoice."
  const totalLabel = isReceipt ? 'Amount Paid' : 'Total Due'
  const paymentCta = isReceipt
    ? ''
    : `
      <p style="font-size:14px;line-height:1.6;">Make checks payable to ${INVOICE_CHECK_PAYEE} and mail to:<br />${INVOICE_MAILING_ADDRESS}</p>
      <a href="${venmoUrl}" style="display:inline-block;background:#008CFF;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:600;">
        Pay with Venmo — $${total.toFixed(2)}
      </a>`

  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:0;background:#f9fafb;font-family:Arial,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">

    <div style="background:#16a34a;padding:24px 32px;">
      <h1 style="margin:0;color:#ffffff;font-size:22px;font-weight:700;">Sasquatch Carpet Cleaning</h1>
      <p style="margin:4px 0 0;color:#bbf7d0;font-size:14px;">${title}</p>
    </div>

    <div style="padding:24px 32px;">
      <p style="margin:0 0 4px;font-size:15px;font-weight:600;color:#111827;">Hi ${customerName},</p>
      <p style="margin:0 0 20px;font-size:14px;color:#6b7280;">${intro}</p>

      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
        <thead>
          <tr style="background:#f3f4f6;">
            <th style="padding:8px 12px;text-align:left;font-weight:600;color:#374151;">Description</th>
            <th style="padding:8px 12px;text-align:center;font-weight:600;color:#374151;">Qty</th>
            <th style="padding:8px 12px;text-align:right;font-weight:600;color:#374151;">Unit Price</th>
            <th style="padding:8px 12px;text-align:right;font-weight:600;color:#374151;">Total</th>
          </tr>
        </thead>
        <tbody>
          ${itemRows}
        </tbody>
        <tfoot>
          ${discountAmount > 0 ? `<tr><td colspan="3" style="padding:12px 12px 0;text-align:right;color:#6b7280;">Subtotal</td><td style="padding:12px 12px 0;text-align:right;color:#374151;">$${subtotal.toFixed(2)}</td></tr><tr><td colspan="3" style="padding:6px 12px 0;text-align:right;font-weight:600;color:#166534;">${discountLabel}</td><td style="padding:6px 12px 0;text-align:right;font-weight:600;color:#16a34a;">−$${discountAmount.toFixed(2)}</td></tr>` : ''}
          <tr>
            <td colspan="3" style="padding:12px 12px 0;text-align:right;font-weight:700;color:#111827;font-size:15px;">${totalLabel}</td>
            <td style="padding:12px 12px 0;text-align:right;font-weight:700;color:#16a34a;font-size:15px;">$${total.toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>

      <p style="margin:0 0 4px;font-size:13px;color:#6b7280;">Service address: ${address}</p>
      <p style="margin:0 0 20px;font-size:13px;color:#6b7280;">Date: ${serviceDate}</p>

      ${paymentCta}

      ${buildPhotoGrid(photoUrls)}

      <p style="margin:24px 0 0;font-size:13px;color:#9ca3af;">Questions? Call or text us anytime. We appreciate your business!</p>
    </div>
  </div>
</body>
</html>`
}

export class PaidReceiptUnavailable extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message)
  }
}

export async function loadInvoiceEmailPhotos(
  db: SupabaseClient,
  appointmentId?: string,
) {
  if (!appointmentId) return []
  const { data } = await db
    .from('ops_job_photos')
    .select('public_url')
    .eq('appointment_id', appointmentId)
    .neq('label', 'fiber_check')
    .order('created_at', { ascending: true })
  return (data ?? []).map((photo) => photo.public_url as string)
}

export async function preparePaidReceipt(
  db: SupabaseClient,
  invoiceId: string,
) {
  const { data: invoice, error } = await db
    .from('ops_invoices')
    .select(invoiceEmailSelect)
    .eq('id', invoiceId)
    .maybeSingle()
  if (error) throw error
  if (!invoice) throw new PaidReceiptUnavailable('Invoice not found', 404)
  if (
    invoice.payment_status !== 'paid' ||
    ['void', 'voided', 'draft'].includes(invoice.status)
  )
    throw new PaidReceiptUnavailable(
      'Only an existing paid invoice can be sent as a receipt',
    )
  const appointment = Array.isArray(invoice.ops_appointments)
    ? invoice.ops_appointments[0]
    : invoice.ops_appointments
  const customer = Array.isArray(appointment?.ops_customers)
    ? appointment.ops_customers[0]
    : appointment?.ops_customers
  const address = Array.isArray(appointment?.ops_service_addresses)
    ? appointment.ops_service_addresses[0]
    : appointment?.ops_service_addresses
  const recipient = customer?.email?.trim()
  if (
    !isDeliverableCustomerEmail(recipient) ||
    !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(recipient)
  )
    throw new PaidReceiptUnavailable(
      'The customer has no valid saved email address',
    )
  if (customer?.email_opt_out === true)
    throw new PaidReceiptUnavailable(
      'Customer is suppressed from email communications',
    )
  if (customer?.phone) {
    const { data: blocked, error: suppressionError } = await db.rpc(
      'is_phone_blacklisted',
      { p_phone: customer.phone },
    )
    if (suppressionError) throw suppressionError
    if (blocked)
      throw new PaidReceiptUnavailable(
        'Customer is suppressed from email communications',
      )
  }

  const total = Number(invoice.total)
  const invoiceNumber = Number(invoice.invoice_number)
  if (!invoiceNumber || !Number.isFinite(total) || total < 0)
    throw new PaidReceiptUnavailable(
      'Invoice number or paid total is unavailable',
    )
  const subtotal = Number(invoice.subtotal ?? total)
  const discountAmount =
    Number(invoice.discount_amount || 0) +
    Number(invoice.percentage_discount_amount || 0)
  const discountLabel = invoiceDiscountLabel(invoice.discount_metadata)
  const customerName =
    customer?.business_name || customer?.full_name || 'Valued Customer'
  const serviceAddress = address
    ? `${address.street_1}, ${address.city}, ${address.state} ${address.zip_code}`
    : 'your service address'
  const serviceDate = appointment?.appointment_date ?? ''
  const lineItems = sortLineItems(invoice.ops_invoice_line_items ?? []).filter(
    (line) => !line.excluded_at,
  )
  const photoUrls = await loadInvoiceEmailPhotos(db, appointment?.id)
  const subject = `Your receipt from Sasquatch Carpet Cleaning — $${total.toFixed(2)} paid`
  const attachmentName = `INV-${invoiceId.replace(/-/g, '').slice(-6).toUpperCase()}.pdf`
  const from =
    process.env.OPS_EMAIL_FROM ||
    'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
  const html = buildInvoiceEmailHtml(
    customerName,
    serviceAddress,
    serviceDate,
    lineItems,
    subtotal,
    discountAmount,
    discountLabel,
    total,
    '',
    photoUrls,
    'receipt',
  )
  const pdf = {
    invoiceId,
    invoiceNumber,
    isPaid: true,
    customerName,
    serviceAddress,
    serviceDate,
    lineItems,
    discountAmount,
    discountLabel,
    subtotal,
    total,
  }
  return {
    pdf,
    preview: {
      invoice_id: invoiceId,
      invoice_number: invoiceNumber,
      from,
      recipient,
      subject,
      html,
      attachment: { filename: attachmentName, content_type: 'application/pdf' },
      receipt: {
        customer_name: customerName,
        service_address: serviceAddress,
        service_date: serviceDate,
        subtotal,
        discount_amount: discountAmount,
        discount_label: discountLabel,
        total_paid: total,
        line_items: lineItems.map(
          ({ description, quantity, unit_price, line_total }) => ({
            description,
            quantity,
            unit_price,
            line_total,
          }),
        ),
      },
    },
  }
}

const deliveryTable = 'ops_paid_receipt_deliveries'
const deliveryFields = 'id, invoice_id, recipient, status, provider_id, sent_at'

export async function readPaidReceiptDelivery(db: SupabaseClient, id: string) {
  const { data, error } = await db
    .from(deliveryTable)
    .select(deliveryFields)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data
}

export async function deliverPaidReceipt(
  db: SupabaseClient,
  prepared: Awaited<ReturnType<typeof preparePaidReceipt>>,
  operationId: string,
) {
  const { preview, pdf } = prepared
  const resendKey = process.env.RESEND_API_KEY
  if (!resendKey) throw new Error('Email service is not configured')
  const previous = await readPaidReceiptDelivery(db, operationId)
  if (previous) return previous
  const file = await generateInvoicePDF(pdf)
  if (!file) throw new Error('The receipt PDF could not be generated')
  const { data: claimed, error: claimError } = await db
    .from(deliveryTable)
    .upsert(
      {
        id: operationId,
        invoice_id: preview.invoice_id,
        recipient: preview.recipient,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    )
    .select(deliveryFields)
    .maybeSingle()
  if (claimError?.code === '23505')
    throw new Error(
      'This invoice already has a receipt send with an unresolved outcome',
    )
  if (claimError) throw claimError
  if (!claimed)
    return (
      (await readPaidReceiptDelivery(db, operationId)) ?? {
        status: 'unknown',
        recipient: preview.recipient,
        provider_id: null,
      }
    )

  const resend = new Resend(resendKey)
  const message = {
    from: preview.from,
    to: preview.recipient,
    subject: preview.subject,
    html: preview.html,
    attachments: [{ filename: preview.attachment.filename, content: file }],
  }
  const options = { idempotencyKey: 'sightings-paid-receipt/' + operationId }
  // Reuse the same immutable message and provider key on an ambiguous response.
  const attempt = () => resend.emails.send(message, options).catch(() => null)
  let response = await attempt()
  if (
    !response?.data?.id &&
    (!response ||
      !response.error ||
      !response.error.statusCode ||
      response.error.statusCode >= 500)
  )
    response = await attempt()
  const providerId = response?.data?.id
  const status = providerId ? 'sent' : 'unknown'
  const { data, error } = await db
    .from(deliveryTable)
    .update({
      status,
      provider_id: providerId ?? null,
      sent_at: providerId ? new Date().toISOString() : null,
    })
    .eq('id', operationId)
    .select(deliveryFields)
    .single()
  if (error)
    throw new Error(
      'Receipt provider was called. Read the saved send attempt before retrying.',
    )
  return data
}
