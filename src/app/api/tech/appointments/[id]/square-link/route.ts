import { NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import {
  getAssignedTechAppointment,
  shouldHideTechPricing,
} from '@/lib/tech/appointments'
import { getRestorationBalanceCents } from '@/lib/ops/restoration-balance'
import { createSquarePaymentLink } from '@/lib/payments/square'
import {
  buildPublicPaymentUrl,
  createInvoicePaymentToken,
} from '@/lib/payments/signed-payment-link'
import { normalizeUsPhoneInput, sendCustomerSMSWithResult } from '@/lib/twilio'
import { paymentTextSenderName } from '@/lib/ops/payment-texts'
import { createAdminClient } from '@/supabase/server'

function publicSiteOrigin(request: Request): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.SITE_URL ||
    new URL(request.url).origin
  ).replace(/\/+$/, '')
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole(['admin', 'owner', 'tech'])
    const supabase = createAdminClient()
    const { id } = await params
    const appointment = await getAssignedTechAppointment(
      supabase,
      access.id,
      id,
    )

    if (!appointment) {
      return NextResponse.json({ error: 'Job not found' }, { status: 404 })
    }
    if (appointment.hidePricing || !appointment.invoice) {
      return NextResponse.json(
        { error: 'Payment collection is unavailable for this job' },
        { status: 403 },
      )
    }

    const { data: current, error: currentError } = await supabase
      .from('ops_appointments')
      .select(
        `
          id,
          ops_customers!ops_appointments_customer_id_fkey (
            full_name,
            business_name,
            phone
          ),
          ops_recurring_templates (
            invoice_mode
          )
        `,
      )
      .eq('id', id)
      .eq('assigned_staff_user_id', access.staff?.id ?? access.id)
      .single()

    if (currentError) throw currentError
    if (shouldHideTechPricing(current)) {
      return NextResponse.json(
        { error: 'Payment collection is unavailable for this job' },
        { status: 403 },
      )
    }

    const body = (await request.json().catch(() => null)) as {
      send_to_phone?: string
    } | null
    const rawSendToPhone =
      typeof body?.send_to_phone === 'string' ? body.send_to_phone.trim() : ''
    const sendToPhoneOverride = rawSendToPhone
      ? normalizeUsPhoneInput(rawSendToPhone)
      : null
    if (rawSendToPhone && !sendToPhoneOverride) {
      return NextResponse.json(
        { error: 'Enter a valid 10-digit US phone number to send to' },
        { status: 422 },
      )
    }

    const total = Number(appointment.invoice.total || 0)
    if (!Number.isFinite(total) || total <= 0) {
      return NextResponse.json(
        { error: 'Invoice total must be greater than zero' },
        { status: 422 },
      )
    }
    if (appointment.restorationProjectId) {
      const balance = await getRestorationBalanceCents(supabase, appointment.restorationProjectId)
      if (!balance || balance.balanceCents <= 0 || balance.balanceCents !== Math.round(total * 100)) {
        return NextResponse.json(
          { error: 'Use the restoration Money screen to send a link for the remaining balance.' },
          { status: 409 },
        )
      }
    }
    const destinationPhone = sendToPhoneOverride ?? appointment.customerPhone
    if (!destinationPhone) {
      return NextResponse.json(
        { error: 'No phone number on file for this customer' },
        { status: 422 },
      )
    }

    const customerName =
      appointment.businessName || appointment.customerName || 'Valued Customer'
    const invoiceNumber = appointment.invoice.invoiceNumber
    if (!invoiceNumber) {
      return NextResponse.json(
        { error: 'Invoice number is missing for this invoice' },
        { status: 422 },
      )
    }
    const paymentLink = await createSquarePaymentLink({
      invoiceId: appointment.invoice.id,
      invoiceNumber,
      amount: total,
      customerName,
      description: `Job ${appointment.id}`,
    })
    const { error: squareLinkError } = await supabase
      .from('ops_invoices')
      .update({
        square_payment_link_id: paymentLink.id,
        square_order_id: paymentLink.orderId,
        square_payment_link_url: paymentLink.url,
        square_payment_link_cents: Math.round(total * 100),
      })
      .eq('id', appointment.invoice.id)
    if (squareLinkError) throw squareLinkError
    const customerPaymentUrl = buildPublicPaymentUrl(
      publicSiteOrigin(request),
      createInvoicePaymentToken({
        invoiceId: appointment.invoice.id,
        provider: 'square',
      }),
    )

    const smsBody = [
      `Hi ${customerName} — here's your invoice from Sasquatch Carpet Cleaning.`,
      ``,
      `Invoice #${invoiceNumber}`,
      `Total due: $${total.toFixed(2)}`,
      `Pay securely by card: ${customerPaymentUrl}`,
      ``,
      `Questions? Call or text us anytime. Thank you!`,
    ].join('\n')

    const sms = await sendCustomerSMSWithResult(
      destinationPhone,
      smsBody,
      undefined,
      'square_payment_link',
      undefined,
      {
        invoiceId: appointment.invoice.id,
        sentBy: paymentTextSenderName(access),
      },
    )

    return NextResponse.json({
      ok: true,
      payment_url: customerPaymentUrl,
      provider_payment_url: paymentLink.url,
      sms,
    })
  } catch (error) {
    console.error('[tech/appointments/:id/square-link][POST]', error)
    const status =
      error instanceof Error && error.message === 'Not authorized' ? 401 : 500
    return NextResponse.json(
      {
        error:
          status === 401
            ? 'Unauthorized'
            : error instanceof Error
              ? error.message
              : 'Failed to send Square payment link',
      },
      { status },
    )
  }
}
