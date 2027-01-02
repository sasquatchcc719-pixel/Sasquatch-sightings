import { sortLineItems } from '@/lib/ops/line-item-order'
import type { InvoiceServiceLinks } from '@/lib/ops/service-photos'
import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomUUID } from 'node:crypto'
import { Resend } from 'resend'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { assertTechInvoiceAccess } from '@/lib/ops/tech-job-access'
import {
  normalizeUsPhoneInput,
  sendCustomerSMS,
  sendCustomerSMSWithResult,
} from '@/lib/twilio'
import {
  getQBInvoicePaymentLink,
  syncAppointmentToQuickBooks,
} from '@/lib/quickbooks-api'
import { getQBConnectionStatus } from '@/lib/quickbooks-auth'
import { generateInvoicePDF } from '@/lib/ops/pdf/generate'
import { createSquarePaymentLink } from '@/lib/payments/square'
import { buildVenmoPaymentLink } from '@/lib/payments/venmo'
import {
  buildPublicPaymentUrl,
  createInvoicePaymentToken,
} from '@/lib/payments/signed-payment-link'
import { getRestorationBalanceCents } from '@/lib/ops/restoration-balance'
import { isBlacklisted } from '@/lib/blacklist'
import { buildEmailHtml as buildBrandedEmailHtml } from '@/lib/ops/communications'
import { isDeliverableCustomerEmail } from '@/lib/ops/email'
import { paymentTextSenderName } from '@/lib/ops/payment-texts'
import {
  buildInvoiceEmailHtml,
  deliverPaidReceipt,
  invoiceDiscountLabel,
  invoiceEmailSelect,
  loadInvoiceEmailPhotos,
  preparePaidReceipt,
  PaidReceiptUnavailable,
} from '@/lib/ops/paid-receipt'

const VENMO_USERNAME = process.env.VENMO_BUSINESS_USERNAME ?? 'SasquatchCarpet'
const SQUARE_EMAIL_REVIEW_MS = 30 * 60 * 1000
const SQUARE_EMAIL_LINK_MS = 30 * 24 * 60 * 60 * 1000

function publicSiteOrigin(request: NextRequest): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    request.nextUrl.origin
  ).replace(/\/+$/, '')
}

function invoicePaymentUrl(
  request: NextRequest,
  invoiceId: string,
  provider: 'square' | 'venmo',
): string {
  return buildPublicPaymentUrl(
    publicSiteOrigin(request),
    createInvoicePaymentToken({ invoiceId, provider }),
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to send invoice'
}

function buildSmsBody(
  customerName: string,
  address: string,
  total: number,
  venmoUrl: string,
): string {
  return [
    `Hi ${customerName} — here's your invoice from Sasquatch Carpet Cleaning.`,
    ``,
    `Service address: ${address}`,
    `Total due: $${total.toFixed(2)}`,
    ``,
    `Pay via Venmo: ${venmoUrl}`,
    ``,
    `Questions? Call or text us anytime. Thank you!`,
  ].join('\n')
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole([
      'admin',
      'owner',
      'dispatcher',
      'tech',
    ])
    const supabase = createAdminClient()
    const { id } = await params
    await assertTechInvoiceAccess(supabase, access, id)
    const smsMeta = {
      invoiceId: id,
      sentBy: paymentTextSenderName(access),
    }
    const body = (await request.json()) as {
      channel: 'sms' | 'email' | 'both'
      type?:
        | 'invoice'
        | 'payment_link'
        | 'venmo_payment_link'
        | 'square_payment_link'
        | 'receipt'
      send_to_phone?: string
      preview?: boolean
      review?: { createdAt: number; fingerprint: string }
    }
    const { channel, type } = body

    if (!channel || !['sms', 'email', 'both'].includes(channel)) {
      return NextResponse.json({ error: 'Invalid channel' }, { status: 400 })
    }

    const rawSendToPhone =
      typeof body.send_to_phone === 'string' ? body.send_to_phone.trim() : ''
    const sendToPhoneOverride = rawSendToPhone
      ? normalizeUsPhoneInput(rawSendToPhone)
      : null
    if (rawSendToPhone && !sendToPhoneOverride) {
      return NextResponse.json(
        { error: 'Enter a valid 10-digit US phone number to send to.' },
        { status: 422 },
      )
    }

    if (type === 'receipt') {
      if (channel !== 'email')
        return NextResponse.json(
          { error: 'Receipts can only be emailed.' },
          { status: 400 },
        )
      const prepared = await preparePaidReceipt(supabase, id).catch(
        (error: unknown) => {
          if (error instanceof PaidReceiptUnavailable) return error
          throw error
        },
      )
      if (prepared instanceof PaidReceiptUnavailable)
        return NextResponse.json(
          { error: prepared.message },
          { status: prepared.status },
        )
      if (body.preview === true)
        return NextResponse.json({ receipt: prepared.preview })
      const delivery = await deliverPaidReceipt(
        supabase,
        prepared,
        randomUUID(),
      )
      if (delivery.status !== 'sent')
        return NextResponse.json(
          {
            error:
              'Receipt outcome could not be verified. Check the existing send receipt before sending again.',
            delivery,
          },
          { status: 409 },
        )
      return NextResponse.json({
        ok: true,
        email_delivery: { to: delivery.recipient, id: delivery.provider_id },
      })
    }

    // Fetch invoice with all data needed for the message
    const { data: invoice, error: invoiceError } = await supabase
      .from('ops_invoices')
      .select(invoiceEmailSelect)
      .eq('id', id)
      .single()

    if (invoiceError || !invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 })
    }

    const appointment = Array.isArray(invoice.ops_appointments)
      ? invoice.ops_appointments[0]
      : invoice.ops_appointments

    const customer = appointment
      ? Array.isArray(appointment.ops_customers)
        ? appointment.ops_customers[0]
        : appointment.ops_customers
      : null

    const address = appointment
      ? Array.isArray(appointment.ops_service_addresses)
        ? appointment.ops_service_addresses[0]
        : appointment.ops_service_addresses
      : null

    const customerName =
      customer?.business_name || customer?.full_name || 'Valued Customer'
    const customerPhone = sendToPhoneOverride ?? customer?.phone ?? null
    const customerEmail = customer?.email ?? null
    const customerEmailOptOut = customer?.email_opt_out === true
    const blacklistPhone = channel === 'email' ? customer?.phone : customerPhone
    const customerBlacklisted = blacklistPhone
      ? await isBlacklisted(blacklistPhone)
      : false
    const total = Number(invoice.total || 0)
    const invoiceNumber = Number(invoice.invoice_number || 0)
    if (!invoiceNumber) {
      return NextResponse.json(
        { error: 'Invoice number is missing for this invoice.' },
        { status: 422 },
      )
    }

    if (type === 'square_payment_link' && appointment?.restoration_project_id) {
      const balance = await getRestorationBalanceCents(supabase, appointment.restoration_project_id)
      if (!balance || balance.balanceCents <= 0 || balance.balanceCents !== Math.round(total * 100)) {
        return NextResponse.json(
          { error: 'Use the restoration Money screen to send a link for the remaining balance.' },
          { status: 409 },
        )
      }
    }

    if (type === 'square_payment_link' && channel === 'email') {
      const template = appointment?.ops_recurring_templates
      const recurring = Array.isArray(template) ? template[0] : template
      if (
        invoice.payment_status !== 'unpaid' ||
        ['paid', 'void', 'voided'].includes(invoice.status) ||
        !Number.isFinite(total) ||
        total <= 0 ||
        customer?.billing_mode === 'monthly_consolidated' ||
        recurring?.invoice_mode === 'batch_monthly'
      ) {
        return NextResponse.json(
          { error: 'This invoice is unavailable for Square payment by email.' },
          { status: 422 },
        )
      }
      if (!isDeliverableCustomerEmail(customerEmail)) {
        return NextResponse.json(
          { error: 'Add and save a valid customer email before sending.' },
          { status: 422 },
        )
      }
      if (customerEmailOptOut || customerBlacklisted) {
        return NextResponse.json(
          { error: 'Customer is suppressed from email communications.' },
          { status: 422 },
        )
      }

      const from =
        process.env.OPS_EMAIL_FROM ||
        'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
      const to = customerEmail.trim()
      const amount = `$${total.toFixed(2)}`
      const subject = `Sasquatch Carpet Cleaning | Payment for invoice #${invoiceNumber}`
      const message = [
        `Hi ${customerName},`,
        'Thank you for choosing Sasquatch Carpet Cleaning. We appreciate the opportunity to help.',
        `The balance for invoice #${invoiceNumber} is ${amount}. You can pay securely by card using the Square link below.`,
      ].join('\n\n')
      const action = `Pay ${amount} securely with Square`
      const closing = 'Thank you,\nSasquatch Carpet Cleaning'
      const renderEmail = (url: string) =>
        buildBrandedEmailHtml(message, 'square_payment_link', {
          cta: { label: action, url },
          afterCtaBody: closing,
        })
      const now = Date.now()
      const createdAt = body.preview === true ? now : body.review?.createdAt
      if (
        typeof createdAt !== 'number' ||
        !Number.isSafeInteger(createdAt) ||
        createdAt > now ||
        now - createdAt >= SQUARE_EMAIL_REVIEW_MS
      ) {
        return NextResponse.json(
          { error: 'Review the payment email before sending.' },
          { status: 409 },
        )
      }
      const fingerprint = createHash('sha256')
        .update(
          JSON.stringify({
            id,
            from,
            to,
            subject,
            message,
            action,
            closing,
            createdAt,
          }),
        )
        .digest('hex')
      if (body.preview === true) {
        return NextResponse.json({
          email_preview: {
            to,
            subject,
            html: renderEmail('#'),
            review: { createdAt, fingerprint },
          },
        })
      }
      if (body.review?.fingerprint !== fingerprint) {
        return NextResponse.json(
          {
            error: 'The payment email changed. Review it again before sending.',
          },
          { status: 409 },
        )
      }

      const resendKey = process.env.RESEND_API_KEY
      if (!resendKey) {
        return NextResponse.json(
          { error: 'Email service not configured.' },
          { status: 422 },
        )
      }
      const url = buildPublicPaymentUrl(
        publicSiteOrigin(request),
        createInvoicePaymentToken({
          invoiceId: id,
          provider: 'square',
          expiresAt: new Date(createdAt + SQUARE_EMAIL_LINK_MS),
        }),
      )
      const { data, error } = await new Resend(resendKey).emails.send(
        {
          from,
          to,
          subject,
          text: [
            message,
            `${action}\n${url}`,
            closing,
            'Questions or changes? Text us at (719) 249-8791 and we’ll help.',
          ].join('\n\n'),
          html: renderEmail(url),
        },
        { idempotencyKey: `square-payment-email-${fingerprint}` },
      )
      if (error || !data?.id) {
        return NextResponse.json(
          {
            error: error?.message || 'Email provider did not confirm the send.',
          },
          { status: 502 },
        )
      }
      return NextResponse.json({ email_delivery: { to, id: data.id } })
    }

    const serviceDate = appointment?.appointment_date ?? ''
    const addressText = address
      ? `${address.street_1}, ${address.city}, ${address.state} ${address.zip_code}`
      : 'your service address'

    // Excluded work (fiber we could not safely clean, customer declines) stays
    // on the internal record but never reaches the customer's invoice.
    const lineItems = sortLineItems(
      (invoice.ops_invoice_line_items || []) as Array<
        {
          description: string
          quantity: number
          unit_price: number
          line_total: number
          excluded_at?: string | null
        } & InvoiceServiceLinks
      >,
    ).filter((line) => !line.excluded_at)

    const venmoUrl = buildVenmoPaymentLink({
      username: VENMO_USERNAME,
      invoiceNumber,
      amount: total,
      customerName,
    })

    const photoUrls = await loadInvoiceEmailPhotos(supabase, appointment?.id)

    const errors: string[] = []
    let emailDelivery: { to: string; id?: string } | null = null

    if (type === 'square_payment_link') {
      if (!customerPhone) {
        return NextResponse.json(
          { error: 'No phone number on file for this customer.' },
          { status: 422 },
        )
      }

      const paymentLink = await createSquarePaymentLink({
        invoiceId: id,
        invoiceNumber,
        amount: total,
        customerName,
        description: addressText,
      })
      const { error: squareLinkError } = await supabase
        .from('ops_invoices')
        .update({
          square_payment_link_id: paymentLink.id,
          square_order_id: paymentLink.orderId,
          square_payment_link_url: paymentLink.url,
          square_payment_link_cents: Math.round(total * 100),
        })
        .eq('id', id)
      if (squareLinkError) throw squareLinkError
      const customerPaymentUrl = invoicePaymentUrl(request, id, 'square')

      const linkBody = [
        `Hi ${customerName} — here's your invoice from Sasquatch Carpet Cleaning.`,
        ``,
        `Invoice #${invoiceNumber}`,
        `Total due: $${total.toFixed(2)}`,
        `Pay securely by card: ${customerPaymentUrl}`,
        ``,
        `Questions? Call or text us anytime. Thank you!`,
      ].join('\n')

      const sms = await sendCustomerSMSWithResult(
        customerPhone,
        linkBody,
        undefined,
        'square_payment_link',
        undefined,
        smsMeta,
      )
      return NextResponse.json({
        ok: true,
        payment_url: customerPaymentUrl,
        provider_payment_url: paymentLink.url,
        sms,
      })
    }

    if (type === 'venmo_payment_link') {
      if (!customerPhone) {
        return NextResponse.json(
          { error: 'No phone number on file for this customer.' },
          { status: 422 },
        )
      }
      const customerPaymentUrl = invoicePaymentUrl(request, id, 'venmo')

      const linkBody = [
        `Hi ${customerName} — here's your invoice from Sasquatch Carpet Cleaning.`,
        ``,
        `Invoice #${invoiceNumber}`,
        `Total due: $${total.toFixed(2)}`,
        `Pay with Venmo: ${customerPaymentUrl}`,
        ``,
        `Questions? Call or text us anytime. Thank you!`,
      ].join('\n')

      const sms = await sendCustomerSMSWithResult(
        customerPhone,
        linkBody,
        undefined,
        'venmo_payment_link',
        undefined,
        smsMeta,
      )
      return NextResponse.json({
        ok: true,
        payment_url: customerPaymentUrl,
        provider_payment_url: venmoUrl,
        sms,
      })
    }

    // Payment link SMS — fetch a QuickBooks invoice pay link and text it.
    // Do not silently fall back to Venmo here; this action is specifically
    // for proving the QuickBooks Payments flow.
    if (type === 'payment_link') {
      if (!customerPhone) {
        return NextResponse.json(
          { error: 'No phone number on file for this customer.' },
          { status: 422 },
        )
      }

      if (total <= 0) {
        return NextResponse.json(
          { error: 'Invoice total must be greater than zero.' },
          { status: 422 },
        )
      }

      const qbStatus = await getQBConnectionStatus()
      if (!qbStatus.connected || !qbStatus.sync_enabled) {
        return NextResponse.json(
          {
            error:
              'QuickBooks is not connected or invoice sync is turned off. Connect QuickBooks in Operations Settings first.',
          },
          { status: 422 },
        )
      }

      if (!appointment?.id) {
        return NextResponse.json(
          {
            error:
              'This invoice is not linked to a job, so it cannot sync to QuickBooks.',
          },
          { status: 422 },
        )
      }

      let paymentUrl: string | null = null
      let quickBooksInvoiceId = invoice.quickbooks_invoice_id

      if (!quickBooksInvoiceId) {
        try {
          await syncAppointmentToQuickBooks(appointment.id)
        } catch (syncError) {
          console.error(
            '[ops/invoices/:id/send][payment_link] QB sync failed:',
            syncError,
          )
          return NextResponse.json(
            {
              error:
                syncError instanceof Error
                  ? syncError.message
                  : 'QuickBooks sync failed before creating the payment link.',
            },
            { status: 422 },
          )
        }

        const { data: syncedInvoice } = await supabase
          .from('ops_invoices')
          .select('quickbooks_invoice_id')
          .eq('id', id)
          .single()
        quickBooksInvoiceId = syncedInvoice?.quickbooks_invoice_id ?? null
      }

      if (quickBooksInvoiceId) {
        paymentUrl = await getQBInvoicePaymentLink(quickBooksInvoiceId)
      }

      if (!paymentUrl) {
        return NextResponse.json(
          {
            error:
              'QuickBooks synced the invoice, but did not return an online payment link. Check that QuickBooks Payments is enabled for invoices.',
          },
          { status: 422 },
        )
      }

      const linkBody = [
        `Hi ${customerName} — here's your invoice from Sasquatch Carpet Cleaning.`,
        ``,
        `Total due: $${total.toFixed(2)}`,
        `Pay securely online: ${paymentUrl}`,
        ``,
        `Questions? Call or text us anytime. Thank you!`,
      ].join('\n')

      const sms = await sendCustomerSMSWithResult(
        customerPhone,
        linkBody,
        undefined,
        'payment_link',
        undefined,
        smsMeta,
      )
      return NextResponse.json({ ok: true, payment_url: paymentUrl, sms })
    }

    // Send SMS
    if (channel === 'sms' || channel === 'both') {
      if (!customerPhone) {
        errors.push('No phone number on file for this customer.')
      } else {
        const smsBody = buildSmsBody(customerName, addressText, total, venmoUrl)
        await sendCustomerSMS(
          customerPhone,
          smsBody,
          undefined,
          'invoice_send',
          undefined,
          smsMeta,
        )
      }
    }

    // Send email
    if (channel === 'email' || channel === 'both') {
      if (!customerEmail) {
        errors.push('No email address on file for this customer.')
      } else if (customerEmailOptOut || customerBlacklisted) {
        errors.push('Customer is suppressed from email communications.')
      } else {
        const resendKey = process.env.RESEND_API_KEY
        if (!resendKey) {
          errors.push('Email service not configured.')
        } else {
          const resend = new Resend(resendKey)
          const fromEmail =
            process.env.OPS_EMAIL_FROM ||
            'Sasquatch Carpet Cleaning <onboarding@resend.dev>'

          const discountAmount =
            Number(
              (invoice as { discount_amount?: number }).discount_amount || 0,
            ) +
            Number(
              (invoice as { percentage_discount_amount?: number })
                .percentage_discount_amount || 0,
            )
          const subtotal = Number(
            (invoice as { subtotal?: number }).subtotal || total,
          )
          const discountLabel = invoiceDiscountLabel(
            (invoice as { discount_metadata?: unknown }).discount_metadata,
          )

          const pdfBuffer = await generateInvoicePDF({
            invoiceId: id,
            invoiceNumber,
            isPaid: invoice.payment_status === 'paid',
            customerName,
            serviceAddress: addressText,
            serviceDate,
            lineItems,
            discountAmount,
            discountLabel,
            subtotal,
            total,
            venmoUrl,
          })

          const shortRef = `INV-${id.replace(/-/g, '').slice(-6).toUpperCase()}`

          const { data: resendData, error: resendError } =
            await resend.emails.send({
              from: fromEmail,
              to: customerEmail,
              subject: `Your invoice from Sasquatch Carpet Cleaning — $${total.toFixed(2)} due`,
              html: buildInvoiceEmailHtml(
                customerName,
                addressText,
                serviceDate,
                lineItems,
                subtotal,
                discountAmount,
                discountLabel,
                total,
                venmoUrl,
                photoUrls,
              ),
              attachments: pdfBuffer
                ? [
                    {
                      filename: `${shortRef}.pdf`,
                      content: pdfBuffer,
                    },
                  ]
                : undefined,
            })

          if (resendError) {
            const msg =
              typeof resendError === 'object' &&
              resendError !== null &&
              'message' in resendError &&
              typeof (resendError as { message: unknown }).message === 'string'
                ? (resendError as { message: string }).message
                : 'Email provider rejected the message.'
            errors.push(msg)
          } else {
            emailDelivery = {
              to: customerEmail,
              id: resendData?.id,
            }
          }
        }
      }
    }

    if (errors.length > 0 && channel !== 'both') {
      return NextResponse.json({ error: errors[0] }, { status: 422 })
    }

    return NextResponse.json({
      ok: true,
      warnings: errors.length > 0 ? errors : undefined,
      email_delivery: emailDelivery ?? undefined,
    })
  } catch (error) {
    console.error('[ops/invoices/:id/send][POST] Error:', error)
    const message = errorMessage(error)
    const status = message === 'Not authorized' ? 401 : 500
    return NextResponse.json(
      { error: status === 401 ? 'Unauthorized' : message },
      { status },
    )
  }
}
