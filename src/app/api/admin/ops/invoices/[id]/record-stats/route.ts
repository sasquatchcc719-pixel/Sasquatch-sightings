import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { recordRevenueFromOpsInvoice } from '@/lib/ops/revenue-from-invoice'
import { sendOpsLifecycleCommunications } from '@/lib/ops/communications'
import { syncAppointmentToQuickBooks } from '@/lib/quickbooks-api'
import { enrollCustomerInDrip } from '@/lib/ops/drip-campaign'
import { assertTechInvoiceAccess } from '@/lib/ops/tech-job-access'
import { suppressPostJobReviewRequest } from '@/lib/ops/review-requests'
import { promoteInvoiceOnJobCompletion } from '@/lib/ops/invoice-on-completion'
import { emailInvoiceOnJobCompletion } from '@/lib/ops/invoice-email-delivery'
import { isWarrantyAppointment } from '@/lib/ops/warranty-appointment'

type Params = { params: Promise<{ id: string }> }

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const access = await requireAnyRole([
      'admin',
      'owner',
      'dispatcher',
      'tech',
    ])
    const supabase = createAdminClient()
    const { id: invoiceId } = await params
    await assertTechInvoiceAccess(supabase, access, invoiceId)

    let driveMinutes: number | null = null
    let markCompleted = true
    let explicitClose = false
    let skipCustomerCommunications = false
    try {
      const body = await request.json()
      if (body?.drive_minutes != null) {
        const n = Number(body.drive_minutes)
        if (Number.isFinite(n)) driveMinutes = Math.max(0, Math.round(n))
      }
      if (body?.mark_completed === false) markCompleted = false
      explicitClose = body?.mark_completed === true
      if (body?.skip_customer_communications === true) {
        skipCustomerCommunications = true
      }
    } catch {
      /* empty body ok */
    }

    const { data: inv } = await supabase
      .from('ops_invoices')
      .select('appointment_id')
      .eq('id', invoiceId)
      .single()

    if (!inv?.appointment_id) {
      return NextResponse.json(
        { error: 'Invoice or appointment not found' },
        { status: 404 },
      )
    }

    // Stats are recorded before status changes. Supply this same server finish
    // time to both writes so duration does not fall back to slot + OMW timer.
    const completedAt = new Date().toISOString()
    const result = await recordRevenueFromOpsInvoice(supabase, {
      invoiceId,
      userId: access.id,
      driveMinutes,
      completedAt: markCompleted ? completedAt : undefined,
    })

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.error === 'Invoice not found' ? 404 : 500 },
      )
    }

    if (markCompleted) {
      const { data: appt } = await supabase
        .from('ops_appointments')
        .select(
          'id, status, completed_at, quoted_total, service_concern_id, ops_appointment_line_items(name_snapshot, service_catalog_items(slug))',
        )
        .eq('id', inv.appointment_id)
        .single()

      if (appt && appt.status !== 'completed') {
        await supabase
          .from('ops_appointments')
          .update({
            status: 'completed',
            completed_at: completedAt,
            updated_at: new Date().toISOString(),
          })
          .eq('id', inv.appointment_id)
        if (skipCustomerCommunications) {
          await suppressPostJobReviewRequest(
            supabase,
            inv.appointment_id,
            'manual quiet close - post-job communications skipped',
          )
        } else {
          await sendOpsLifecycleCommunications({
            event: 'job_finished',
            appointmentId: inv.appointment_id,
          })
        }
      } else if (appt && !appt.completed_at) {
        await supabase
          .from('ops_appointments')
          .update({
            completed_at: completedAt,
            updated_at: new Date().toISOString(),
          })
          .eq('id', inv.appointment_id)
      }

      if (skipCustomerCommunications) {
        await suppressPostJobReviewRequest(
          supabase,
          inv.appointment_id,
          'manual quiet close - post-job communications skipped',
        )
      } else {
        await enrollCustomerInDrip(inv.appointment_id)
      }

      await promoteInvoiceOnJobCompletion(supabase, {
        appointmentId: inv.appointment_id,
        userId: access.id,
        note: 'Job completed while recording stats',
      })
      if (appt) {
        await emailInvoiceOnJobCompletion(supabase, {
          appointmentId: inv.appointment_id,
          previousStatus: appt.status,
          skipCustomerCommunications,
          allowImmediateBilling: explicitClose && !appt.completed_at,
        })
      }

      const noChargeWarranty =
        appt &&
        (Boolean(appt.service_concern_id) ||
          (isWarrantyAppointment(appt) && Number(appt.quoted_total || 0) <= 0))
      if (!noChargeWarranty) {
        void syncAppointmentToQuickBooks(inv.appointment_id).catch((qbErr) =>
          console.error('[record-stats] QB sync:', qbErr),
        )
      }
    }

    if (result.skipped) {
      return NextResponse.json({
        ok: true,
        already_recorded: true,
        message: 'Stats for this job were already recorded.',
      })
    }

    return NextResponse.json({
      ok: true,
      already_recorded: false,
      entry_id: result.entry_id,
    })
  } catch (err) {
    console.error('[record-stats]', err)
    const message =
      err instanceof Error ? err.message : 'Failed to record stats'
    if (message === 'Not authorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
