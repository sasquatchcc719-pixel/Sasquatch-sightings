import { type PricedLine, serviceLineTotal } from '@/lib/ops/service-pricing'
import { sortLineItems } from '@/lib/ops/line-item-order'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { promoteInvoiceOnJobCompletion } from '@/lib/ops/invoice-on-completion'
import { emailInvoiceOnJobCompletion } from '@/lib/ops/invoice-email-delivery'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import {
  applyAppointmentBuffer,
  calculateAppointmentDurationFromTotal,
} from '@/lib/ops/availability'
import {
  getOnMyWaySmsRenderedBody,
  sendOpsLifecycleCommunications,
} from '@/lib/ops/communications'
import { enrollCustomerInDrip } from '@/lib/ops/drip-campaign'
import { getQuickBooksSyncStatus } from '@/lib/quickbooks'
import {
  resyncInvoiceToQuickBooks,
  syncAppointmentToQuickBooks,
} from '@/lib/quickbooks-api'
import { ensureInvoiceQuickBooksSyncJob } from '@/lib/ops/quickbooks-sync-jobs'
import { recordRevenueFromOpsInvoice } from '@/lib/ops/revenue-from-invoice'
import { sendCustomerSMS } from '@/lib/twilio'
import { Resend } from 'resend'
import { suppressPostJobReviewRequest } from '@/lib/ops/review-requests'
import { isBlacklisted } from '@/lib/blacklist'
import {
  leadSourceUpdatePayload,
  normalizeLeadSourceForWrite,
} from '@/lib/server/lead-sources'
import { resolveLocationPartner } from '@/lib/server/location-partner-attribution'
import { assertTechAppointmentAccess } from '@/lib/ops/tech-job-access'
import {
  getTechStatusTransitionError,
  isActiveTechJobStatus,
} from '@/lib/tech/appointments'
import { isWarrantyAppointment } from '@/lib/ops/warranty-appointment'
import { captureAddOnBonusBaseline } from '@/lib/ops/add-on-bonuses'
import { mountainLocalDateTimeToIso } from '@/lib/ops/timesheet-pay'

const jobTimesSchema = z.object({
  expected_updated_at: z.iso.datetime({ offset: true }).nullable(),
  on_my_way_local: z.string().nullable().optional(),
  completed_local: z.string().optional(),
})

function parseMountainJobTime(value: string): string | null {
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value)
  return parts ? mountainLocalDateTimeToIso(parts[1], parts[2]) : null
}

function addMinutesToTime(value: string, minutesToAdd: number): string {
  const [hours, minutes] = value.split(':').map(Number)
  const total = hours * 60 + minutes + minutesToAdd
  const normalized = ((total % 1440) + 1440) % 1440
  const nextHours = Math.floor(normalized / 60)
  const nextMinutes = normalized % 60
  return `${String(nextHours).padStart(2, '0')}:${String(nextMinutes).padStart(2, '0')}:00`
}

/** Normalize any "HH:MM" or "HH:MM:SS" input for Postgres time columns. */
function toDbTime(value: string): string {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(value).trim())
  if (!m) return '09:00:00'
  const h = Math.min(23, Math.max(0, parseInt(m[1], 10)))
  const min = Math.min(59, Math.max(0, parseInt(m[2], 10)))
  const sec = m[3] != null ? Math.min(59, Math.max(0, parseInt(m[3], 10))) : 0
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function parseClockMinutes(value: string): number {
  const [h, m] = toDbTime(value).split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

const APPOINTMENT_SELECT = `
  *,
  lead_source,
  lead_source_key,
  lead_source_detail,
  original_lead_source,
  ops_customers!ops_appointments_customer_id_fkey (
    id,
    full_name,
    first_name,
    last_name,
    business_name,
    email,
    phone,
    email_opt_out,
    notes
  ),
  ops_service_addresses (
    id,
    label,
    street_1,
    street_2,
    city,
    state,
    zip_code,
    gate_code,
    notes
  ),
  ops_appointment_line_items (
    id, sort_order, created_at,
    service_catalog_item_id,
    name_snapshot,
    quantity,
    unit_price,
    duration_minutes,
    buffer_minutes,
    line_total,
    notes,
    pricing_unit_snapshot,
    length_value,
    width_value,
    area_segments,
    service_catalog_items ( slug )
  ),
  ops_invoices (
    id,
    status,
    payment_status,
    sync_status,
    subtotal,
    total,
    quickbooks_invoice_id,
    ops_invoice_line_items (
      id,
      appointment_line_item_id,
      description,
      quantity,
      unit_price,
      line_total
    )
  )
`

async function sendAppointmentCancellationNotifications(
  supabase: ReturnType<typeof createAdminClient>,
  appointmentId: string,
) {
  const { data: appointment, error: appointmentError } = await supabase
    .from('ops_appointments')
    .select(
      `
        id,
        appointment_date,
        start_time,
        ops_customers!ops_appointments_customer_id_fkey (
          full_name,
          first_name,
          email,
          phone,
          email_opt_out
        ),
        ops_service_addresses (
          street_1,
          city,
          state,
          zip_code
        )
      `,
    )
    .eq('id', appointmentId)
    .single()

  if (appointmentError) throw appointmentError

  const customer = Array.isArray(appointment.ops_customers)
    ? appointment.ops_customers[0]
    : appointment.ops_customers
  const address = Array.isArray(appointment.ops_service_addresses)
    ? appointment.ops_service_addresses[0]
    : appointment.ops_service_addresses

  if (!customer) return { requested: false, sent: [] as string[] }

  const firstName =
    customer.first_name || customer.full_name?.split(' ')[0] || 'there'
  const dateStr = appointment.appointment_date
  const addressStr = address ? `${address.street_1}, ${address.city}` : ''

  const smsBody = [
    `Hi ${firstName} — your Sasquatch Carpet Cleaning appointment`,
    dateStr ? ` on ${dateStr}` : '',
    addressStr ? ` at ${addressStr}` : '',
    ` has been cancelled.`,
    `\n\nTo rebook, visit sasquatchcarpet.com or call/text us at (719) 249-8791.`,
  ].join('')

  const notifications: Promise<string>[] = []

  if (customer.phone) {
    notifications.push(
      sendCustomerSMS(customer.phone, smsBody, undefined, 'job_cancelled').then(
        () => 'sms',
      ),
    )
  }

  const customerBlacklisted = customer.phone
    ? await isBlacklisted(customer.phone)
    : false

  if (customer.email && !customer.email_opt_out && !customerBlacklisted) {
    const resendKey = process.env.RESEND_API_KEY
    if (resendKey) {
      const resend = new Resend(resendKey)
      const fromEmail =
        process.env.OPS_EMAIL_FROM ||
        'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
      notifications.push(
        resend.emails
          .send(
            {
              from: fromEmail,
              to: customer.email,
              subject:
                'Your Sasquatch Carpet Cleaning appointment has been cancelled',
              html: `
<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;">
  <h2 style="color:#16a34a;">Appointment Cancelled</h2>
  <p>Hi ${firstName},</p>
  <p>Your appointment${dateStr ? ` on <strong>${dateStr}</strong>` : ''}${addressStr ? ` at ${addressStr}` : ''} has been cancelled.</p>
  <p>We apologize for any inconvenience. To rebook, visit our website or give us a call.</p>
  <a href="https://sasquatchcarpet.com" style="display:inline-block;margin-top:16px;padding:10px 24px;background:#16a34a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Rebook Now</a>
  <p style="margin-top:20px;color:#6b7280;font-size:13px;">Questions? Call or text us at (719) 249-8791.</p>
</div>`,
            },
            { idempotencyKey: `job-cancelled/${appointment.id}` },
          )
          .then(({ error }) => {
            if (error) throw new Error(error.message)
            return 'email'
          }),
      )
    }
  }

  const results = await Promise.allSettled(notifications)
  const sent = results
    .filter((result): result is PromiseFulfilledResult<string> => {
      if (result.status === 'rejected') {
        console.error('[ops/appointments/:id][cancel-notify]', result.reason)
        return false
      }
      return true
    })
    .map((result) => result.value)

  return { requested: notifications.length > 0, sent }
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const access = await requireAnyRole([
      'admin',
      'owner',
      'dispatcher',
      'marketing',
    ])
    const supabase = createAdminClient()
    const { id } = await params

    const { data, error } = await supabase
      .from('ops_appointments')
      .select(APPOINTMENT_SELECT)
      .eq('id', id)
      .single()

    if (error) throw error

    const { data: staff, error: staffError } = await supabase
      .from('staff_users')
      .select('id, display_name, is_active, show_on_calendar')
      .order('scheduling_priority', { ascending: true })
    if (staffError) throw staffError

    return NextResponse.json({
      appointment: {
        ...data,
        ops_appointment_line_items: sortLineItems(
          data.ops_appointment_line_items || [],
        ),
      },
      staff: (staff || []).filter(
        (member) =>
          member.id === data.assigned_staff_user_id ||
          (member.is_active && member.show_on_calendar !== false),
      ),
      can_override_conflict: ['admin', 'owner'].includes(String(access.role)),
    })
  } catch (error) {
    console.error('[ops/appointments/:id][GET] Error:', error)
    return NextResponse.json(
      { error: 'Failed to load appointment' },
      { status: 500 },
    )
  }
}

export async function PATCH(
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
    await assertTechAppointmentAccess(supabase, access, id)
    const submitted = await request.json()
    const isJobTimeCorrection = submitted.job_times !== undefined
    if (isJobTimeCorrection && !['admin', 'owner'].includes(access.role)) {
      return NextResponse.json(
        { error: 'Only admins and owners can edit job times' },
        { status: 403 },
      )
    }
    const jobTimes = isJobTimeCorrection
      ? jobTimesSchema.safeParse(submitted.job_times)
      : null
    if (jobTimes && !jobTimes.success) {
      return NextResponse.json({ error: 'Invalid job times' }, { status: 400 })
    }

    const body = jobTimes
      ? { status: 'completed', skip_customer_communications: true }
      : submitted
    if (
      body.expects_gift_card !== undefined &&
      typeof body.expects_gift_card !== 'boolean'
    ) {
      return NextResponse.json(
        { error: 'Gift card intent must be true or false' },
        { status: 400 },
      )
    }
    const allowConflict = body.allow_conflict === true
    if (allowConflict && !['admin', 'owner'].includes(String(access.role))) {
      return NextResponse.json(
        { error: 'Only admins and owners can allow double booking' },
        { status: 403 },
      )
    }

    const { data: current, error: currentError } = await supabase
      .from('ops_appointments')
      .select(
        `
          *,
          ops_appointment_line_items (
            service_catalog_item_id,
            name_snapshot,
            duration_minutes,
            buffer_minutes,
            quantity,
            unit_price,
            service_catalog_items (slug)
          )
        `,
      )
      .eq('id', id)
      .single()

    if (currentError) throw currentError

    if (
      body.assigned_staff_user_id !== undefined &&
      (body.assigned_staff_user_id || null) !== current.assigned_staff_user_id
    ) {
      if (!['admin', 'owner', 'dispatcher'].includes(String(access.role))) {
        return NextResponse.json(
          { error: 'Not authorized to reassign a technician' },
          { status: 403 },
        )
      }
      if (body.assigned_staff_user_id) {
        const { data: staff, error: staffError } = await supabase
          .from('staff_users')
          .select('id, is_active, show_on_calendar')
          .eq('id', body.assigned_staff_user_id)
          .maybeSingle()
        if (staffError) throw staffError
        if (!staff?.is_active || staff.show_on_calendar === false) {
          return NextResponse.json(
            {
              error: 'Select an active technician who is shown on the calendar',
            },
            { status: 400 },
          )
        }
      }
    }

    const appointmentDate = body.appointment_date
      ? String(body.appointment_date).trim()
      : current.appointment_date

    const normStartStr = (t: string) => toDbTime(t).slice(0, 5)
    const nextStartDb = toDbTime(
      body.start_time != null
        ? String(body.start_time)
        : String(current.start_time),
    )

    const startChanged =
      body.start_time != null &&
      normStartStr(String(body.start_time)) !==
        normStartStr(String(current.start_time))
    const dateChanged =
      body.appointment_date != null &&
      String(body.appointment_date).trim() !== String(current.appointment_date)

    // Size the window the same way every booking path does: dollar tiers on
    // the line-item subtotal (see calculateAppointmentDurationFromTotal).
    const scheduleLines = current.ops_appointment_line_items ?? []
    const lineItemSubtotal = scheduleLines.reduce(
      (sum: number, line: PricedLine) => sum + serviceLineTotal(line),
      0,
    )
    const totalMinutesWithBuffer = applyAppointmentBuffer(
      calculateAppointmentDurationFromTotal(lineItemSubtotal, scheduleLines),
    )

    const explicitEndInput =
      typeof body.end_time === 'string' && String(body.end_time).trim() !== ''
    const recalcFromLines = body.recalculate_end_from_line_items === true

    let nextEndDb: string
    if (recalcFromLines && lineItemSubtotal > 0) {
      nextEndDb = addMinutesToTime(
        nextStartDb.slice(0, 5),
        totalMinutesWithBuffer,
      )
    } else if (explicitEndInput) {
      nextEndDb = toDbTime(String(body.end_time))
      if (parseClockMinutes(nextEndDb) <= parseClockMinutes(nextStartDb)) {
        return NextResponse.json(
          { error: 'End time must be after start time' },
          { status: 400 },
        )
      }
    } else if (startChanged || dateChanged) {
      const delta =
        parseClockMinutes(String(current.end_time)) -
        parseClockMinutes(String(current.start_time))
      const safeDelta = Math.max(delta, 15)
      nextEndDb = addMinutesToTime(nextStartDb.slice(0, 5), safeDelta)
    } else {
      nextEndDb = toDbTime(String(current.end_time))
    }

    const nextStatus = body.status ? String(body.status) : current.status
    const scheduleChanged =
      dateChanged ||
      startChanged ||
      normStartStr(nextEndDb) !== normStartStr(String(current.end_time))
    let useBlacklistRescheduleOverride = false
    if (
      scheduleChanged &&
      !['cancelled', 'completed'].includes(nextStatus) &&
      ['admin', 'owner'].includes(String(access.role))
    ) {
      const { data: customer, error: customerError } = await supabase
        .from('ops_customers')
        .select('phone')
        .eq('id', current.customer_id)
        .maybeSingle()
      if (customerError) throw customerError
      useBlacklistRescheduleOverride = Boolean(
        customer?.phone && (await isBlacklisted(customer.phone)),
      )
    }

    if (access.role === 'tech' && body.status !== undefined) {
      const transitionError = getTechStatusTransitionError(
        current.status,
        nextStatus,
      )
      if (transitionError) {
        return NextResponse.json({ error: transitionError }, { status: 409 })
      }
      if (
        nextStatus !== current.status &&
        isActiveTechJobStatus(nextStatus) &&
        current.assigned_staff_user_id
      ) {
        const { data: conflictingJob, error: conflictError } = await supabase
          .from('ops_appointments')
          .select('id, status')
          .eq('assigned_staff_user_id', current.assigned_staff_user_id)
          .in('status', ['on_my_way', 'in_progress'])
          .neq('id', id)
          .limit(1)
          .maybeSingle()
        if (conflictError) throw conflictError
        if (conflictingJob) {
          return NextResponse.json(
            {
              error: 'Finish the other active job before starting this one',
            },
            { status: 409 },
          )
        }
      }
    }
    const skipCustomerCommunications =
      body.skip_customer_communications === true
    const notifyCustomerOnReschedule =
      body.notify_customer_on_reschedule === true
    const isWarrantyWork = isWarrantyAppointment(current)
    const isNoChargeWarranty =
      Boolean(current.service_concern_id) ||
      (isWarrantyWork && Number(current.quoted_total || 0) <= 0)
    const nextPaymentStatus = isNoChargeWarranty
      ? 'waived'
      : body.payment_status
        ? String(body.payment_status)
        : current.payment_status
    const normalizedLeadSource =
      body.lead_source !== undefined || body.lead_source_key !== undefined
        ? await normalizeLeadSourceForWrite({
            supabase,
            sourceKey: body.lead_source_key,
            legacyValue: body.lead_source,
            detail: body.lead_source_detail,
            requireActive: true,
            requirePublic: false,
            allowMissingDetail: true,
          })
        : null

    if (normalizedLeadSource && !normalizedLeadSource.ok) {
      return NextResponse.json(
        { error: normalizedLeadSource.error },
        { status: 400 },
      )
    }

    let nextPartnerId = current.partner_id || null
    if (normalizedLeadSource?.ok) {
      if (normalizedLeadSource.source.source_key === 'nfc_partner') {
        const matchedPartner = await resolveLocationPartner(
          supabase,
          normalizedLeadSource.source.lead_source_detail,
        )
        if (!matchedPartner) {
          return NextResponse.json(
            {
              error:
                'Choose an exact plaque location name or coupon code for this NFC lead.',
            },
            { status: 400 },
          )
        }
        nextPartnerId = matchedPartner.id
      } else {
        nextPartnerId = null
      }
    }

    const nowIso = new Date().toISOString()
    const firstOnMyWayAt =
      (current as { on_my_way_at?: string | null }).on_my_way_at ?? null
    const completedAtExisting =
      (current as { completed_at?: string | null }).completed_at ?? null
    const revertingOnMyWayToScheduled =
      current.status === 'on_my_way' &&
      (nextStatus === 'booked' || nextStatus === 'confirmed')

    // Allow admin to explicitly override on_my_way_at (e.g. duration correction from recurring manager)
    const nextOnMyWayAt =
      body.on_my_way_at !== undefined
        ? (body.on_my_way_at as string | null)
        : revertingOnMyWayToScheduled
          ? null
          : nextStatus === 'on_my_way' && !firstOnMyWayAt
            ? nowIso
            : firstOnMyWayAt
    const nextCompletedAt =
      nextStatus === 'completed' && !completedAtExisting
        ? nowIso
        : completedAtExisting

    if (
      nextStatus !== current.status &&
      (nextStatus === 'on_my_way' || nextStatus === 'in_progress')
    ) {
      await captureAddOnBonusBaseline(supabase, id)
    }

    // Re-link to (or detach from) a recurring series — only owner/dispatcher/admin.
    // Validates template customer_id + service_address_id match the job.
    let nextRecurringTemplateId: string | null | undefined
    if (Object.prototype.hasOwnProperty.call(body, 'recurring_template_id')) {
      if (!['admin', 'owner', 'dispatcher'].includes(String(access.role))) {
        return NextResponse.json(
          { error: 'Not authorized to change recurring template link' },
          { status: 403 },
        )
      }
      if (body.recurring_template_id === null) {
        nextRecurringTemplateId = null
      } else {
        const tid = String(body.recurring_template_id).trim()
        if (!tid) {
          return NextResponse.json(
            { error: 'Invalid recurring_template_id' },
            { status: 400 },
          )
        }
        const { data: tpl, error: tplErr } = await supabase
          .from('ops_recurring_templates')
          .select('id, customer_id, service_address_id')
          .eq('id', tid)
          .maybeSingle()
        if (tplErr || !tpl) {
          return NextResponse.json(
            { error: 'Recurring template not found' },
            { status: 400 },
          )
        }
        if (
          tpl.customer_id !== current.customer_id ||
          tpl.service_address_id !== current.service_address_id
        ) {
          return NextResponse.json(
            {
              error:
                'That template is for a different customer or service address than this job',
            },
            { status: 400 },
          )
        }
        nextRecurringTemplateId = tid
      }
    }

    const updates = {
      appointment_date: appointmentDate,
      start_time: nextStartDb,
      end_time: nextEndDb,
      status: nextStatus,
      payment_status: nextPaymentStatus,
      ...(body.expects_gift_card === undefined
        ? {}
        : { expects_gift_card: body.expects_gift_card }),
      // Giving a parked job a date puts it back on the schedule.
      ...(body.appointment_date || nextStatus === 'booked'
        ? { parked_at: null }
        : {}),
      internal_notes:
        body.internal_notes !== undefined
          ? String(body.internal_notes || '').trim() || null
          : current.internal_notes,
      ...(normalizedLeadSource?.ok
        ? leadSourceUpdatePayload(normalizedLeadSource.source)
        : {
            lead_source: current.lead_source,
            lead_source_key: current.lead_source_key,
            lead_source_detail: current.lead_source_detail,
            original_lead_source: current.original_lead_source,
          }),
      partner_id: nextPartnerId,
      assigned_staff_user_id:
        body.assigned_staff_user_id !== undefined
          ? body.assigned_staff_user_id || null
          : current.assigned_staff_user_id,
      on_my_way_at: nextOnMyWayAt,
      completed_at: nextCompletedAt,
      updated_at: nowIso,
      ...(nextRecurringTemplateId !== undefined
        ? { recurring_template_id: nextRecurringTemplateId }
        : {}),
    }
    let updated
    if (jobTimes) {
      const times = jobTimes.data
      const onMyWayAt =
        typeof times.on_my_way_local === 'string'
          ? parseMountainJobTime(times.on_my_way_local)
          : times.on_my_way_local === null
            ? null
            : firstOnMyWayAt
      const completedAt =
        times.completed_local !== undefined
          ? parseMountainJobTime(times.completed_local)
          : current.status === 'completed'
            ? completedAtExisting
            : null
      if (
        !completedAt ||
        (typeof times.on_my_way_local === 'string' && !onMyWayAt)
      ) {
        return NextResponse.json(
          { error: 'Enter valid Mountain Time dates and times.' },
          { status: 400 },
        )
      }

      const { data, error: correctionError } = await supabase
        .rpc('correct_appointment_job_times', {
          p_appointment_id: id,
          p_expected_updated_at: times.expected_updated_at,
          p_on_my_way_at: onMyWayAt,
          p_completed_at: completedAt,
          p_payment_status: nextPaymentStatus,
          p_changed_by: access.id,
        })
        .single()
      if (correctionError) {
        const statusByCode: Record<string, number> = {
          '22023': 400,
          '40001': 409,
          P0002: 404,
        }
        const status = statusByCode[correctionError.code]
        if (!status) throw correctionError
        return NextResponse.json({ error: correctionError.message }, { status })
      }
      updated = data
      // Saving a correction on a finished job must not replay the close flow.
      if (current.status === 'completed') {
        return NextResponse.json({ appointment: updated })
      }
    } else {
      const { on_my_way_at, completed_at, ...otherUpdates } = updates
      const { data, error: updateError } = allowConflict
        ? await supabase
            .rpc('admin_override_appointment_schedule', {
              p_appointment_id: id,
              p_updates: updates,
            })
            .single()
        : useBlacklistRescheduleOverride
          ? await supabase
              .rpc('admin_reschedule_blacklisted_appointment', {
                p_appointment_id: id,
                p_updates: updates,
              })
              .single()
          : await supabase
              .from('ops_appointments')
              .update({
                ...otherUpdates,
                ...(on_my_way_at !== firstOnMyWayAt ? { on_my_way_at } : {}),
                ...(completed_at !== completedAtExisting
                  ? { completed_at }
                  : {}),
              })
              .eq('id', id)
              .eq('status', current.status)
              .select()
              .maybeSingle()

      if (updateError) throw updateError
      if (!data) {
        return NextResponse.json(
          { error: 'This job changed. Reload it and try again.' },
          { status: 409 },
        )
      }
      updated = data
    }

    const effRecurringTid =
      (updated as { recurring_template_id?: string | null })
        .recurring_template_id ?? null

    // Handle line item updates (for recurring batch visit editing)
    if (Array.isArray(body.line_items)) {
      await supabase
        .from('ops_appointment_line_items')
        .delete()
        .eq('appointment_id', id)

      let insertedApptLines: Array<{
        id: string
        name_snapshot: string
        quantity: number
        unit_price: number
        line_total: number
        sort_order: number | null
      }> = []

      if (body.line_items.length > 0) {
        const lineItemsPayload = (
          body.line_items as Array<{
            service_catalog_item_id?: string | null
            name_snapshot?: string
            quantity?: number | string
            unit_price?: number | string
            duration_minutes?: number | string
            notes?: string | null
          }>
        ).map((item, sortOrder) => {
          const qty = Math.max(1, Number(item.quantity) || 1)
          const price = Math.max(0, Number(item.unit_price) || 0)
          return {
            appointment_id: id,
            sort_order: sortOrder,
            service_catalog_item_id: item.service_catalog_item_id || null,
            name_snapshot: String(item.name_snapshot || '').trim() || 'Service',
            quantity: qty,
            unit_price: price,
            duration_minutes: Math.max(1, Number(item.duration_minutes) || 60),
            buffer_minutes: 0,
            line_total: serviceLineTotal(item, qty, price),
            notes: item.notes ? String(item.notes).trim() || null : null,
          }
        })

        const { data: apptLines, error: lineItemsErr } = await supabase
          .from('ops_appointment_line_items')
          .insert(lineItemsPayload)
          .select(
            'id, name_snapshot, quantity, unit_price, line_total, sort_order',
          )

        if (lineItemsErr) throw lineItemsErr
        insertedApptLines = sortLineItems(apptLines || [])
      }

      const newTotal = insertedApptLines.reduce(
        (sum, line) => sum + Number(line.line_total),
        0,
      )

      await supabase
        .from('ops_appointments')
        .update({ quoted_total: newTotal, updated_at: nowIso })
        .eq('id', id)

      // Keep ops_invoices in sync with the calendar (previously only
      // quoted_total changed, so QuickBooks kept the old amount).
      const { data: invRow } = await supabase
        .from('ops_invoices')
        .select(
          'id, discount_amount, percentage_discount_amount, tax_amount, minimum_charge_adjustment, quickbooks_invoice_id, status',
        )
        .eq('appointment_id', id)
        .maybeSingle()

      if (invRow) {
        await supabase
          .from('ops_invoice_line_items')
          .delete()
          .eq('invoice_id', invRow.id)

        if (insertedApptLines.length > 0) {
          const { error: invLinesErr } = await supabase
            .from('ops_invoice_line_items')
            .insert(
              insertedApptLines.map((line) => ({
                invoice_id: invRow.id,
                appointment_line_item_id: line.id,
                sort_order: line.sort_order,
                description: line.name_snapshot,
                quantity: line.quantity,
                unit_price: line.unit_price,
                line_total: line.line_total,
              })),
            )
          if (invLinesErr) throw invLinesErr
        }

        const discountAmount = Number(invRow.discount_amount || 0)
        const percentageDiscountAmount = Number(
          invRow.percentage_discount_amount || 0,
        )
        const subtotal = Number(newTotal.toFixed(2))
        const total = Number(
          (
            subtotal -
            discountAmount -
            percentageDiscountAmount +
            Number(invRow.minimum_charge_adjustment || 0) +
            Number(invRow.tax_amount || 0)
          ).toFixed(2),
        )

        await supabase
          .from('ops_invoices')
          .update({
            subtotal,
            total,
            updated_at: nowIso,
          })
          .eq('id', invRow.id)

        if (invRow.quickbooks_invoice_id) {
          void resyncInvoiceToQuickBooks(invRow.id).catch((qbErr) =>
            console.error(
              '[ops/appointments/:id][PATCH] QB invoice resync:',
              qbErr,
            ),
          )
        }
      }
    }

    if (
      !jobTimes &&
      (current.status !== nextStatus ||
        current.payment_status !== nextPaymentStatus)
    ) {
      await supabase.from('ops_appointment_status_events').insert({
        appointment_id: id,
        from_status: current.status,
        to_status: nextStatus,
        changed_by: access.id,
        notes: 'Appointment updated from operations job detail',
      })
    }

    // Determine if this is a batch_monthly recurring appointment — skip
    // lifecycle notifications and QB sync for commercial batch clients.
    // A restoration visit never invoices on its own. A water loss spans a
    // mitigation day plus monitor days; nothing is ever dry on day 1, so closing
    // out a single visit must not push a QuickBooks invoice for a job that is
    // still running. The customer is billed once, when the project is closed
    // from whichever monitor day reaches dry standard (see restoration_projects).
    const isRestorationVisit =
      (current as { kind?: string | null }).kind === 'restoration' ||
      Boolean(
        (current as { restoration_project_id?: string | null })
          .restoration_project_id,
      )

    let isBatchMonthlyRecurring = false
    if (effRecurringTid && current.status !== nextStatus) {
      const { data: tplMeta } = await supabase
        .from('ops_recurring_templates')
        .select('invoice_mode')
        .eq('id', effRecurringTid)
        .maybeSingle()
      isBatchMonthlyRecurring = tplMeta?.invoice_mode === 'batch_monthly'
    }

    let lifecycleNotifications: {
      template_key: string
      channel: 'sms' | 'email'
      body: string
      actually_sent?: boolean
    }[] = []
    let cancellationNotifications: Awaited<
      ReturnType<typeof sendAppointmentCancellationNotifications>
    > | null = null

    if (
      current.status !== nextStatus &&
      !isBatchMonthlyRecurring &&
      !skipCustomerCommunications
    ) {
      if (nextStatus === 'on_my_way') {
        const { sent } = await sendOpsLifecycleCommunications({
          event: 'on_my_way',
          appointmentId: id,
        })
        lifecycleNotifications = sent.map((n) => ({
          ...n,
          actually_sent:
            n.channel === 'sms' ? (n.actually_sent ?? true) : undefined,
        }))
        const hasSms = lifecycleNotifications.some((n) => n.channel === 'sms')
        if (!hasSms) {
          const previewBody = await getOnMyWaySmsRenderedBody(id)
          if (previewBody != null) {
            lifecycleNotifications.push({
              template_key: isWarrantyWork
                ? 'on_my_way_warranty_sms'
                : 'on_my_way_sms',
              channel: 'sms',
              body: previewBody,
              actually_sent: false,
            })
          }
        }
      } else if (nextStatus === 'completed') {
        const { sent } = await sendOpsLifecycleCommunications({
          event: 'job_finished',
          appointmentId: id,
        })
        lifecycleNotifications = sent

        if (!effRecurringTid) {
          enrollCustomerInDrip(id).catch((err) =>
            console.error('[drip] enrollment error:', err),
          )
        }
      }
    }

    if (
      notifyCustomerOnReschedule &&
      (dateChanged || startChanged) &&
      !skipCustomerCommunications &&
      nextStatus !== 'cancelled' &&
      nextStatus !== 'completed'
    ) {
      const { sent } = await sendOpsLifecycleCommunications({
        event: 'job_rescheduled',
        appointmentId: id,
      })
      lifecycleNotifications = [...lifecycleNotifications, ...sent]
    }

    if (
      current.status !== nextStatus &&
      nextStatus === 'completed' &&
      skipCustomerCommunications
    ) {
      await suppressPostJobReviewRequest(
        supabase,
        id,
        'manual quiet close - post-job communications skipped',
      )
    }

    // Cancelling a restoration monitor visit puts it back in the tray rather
    // than leaving a dead block on the calendar. The visit still has to happen —
    // it just needs a different slot.
    if (
      current.status !== nextStatus &&
      nextStatus === 'cancelled' &&
      isRestorationVisit
    ) {
      const { data: queued } = await supabase
        .from('restoration_visit_queue')
        .select('id')
        .eq('scheduled_appointment_id', id)
        .maybeSingle()

      if (queued?.id) {
        await supabase
          .from('restoration_visit_queue')
          .update({
            status: 'queued',
            scheduled_appointment_id: null,
            updated_at: nowIso,
          })
          .eq('id', queued.id)

        // Remove the block entirely; the queue row is the record now.
        await supabase.from('ops_appointments').delete().eq('id', id)

        return NextResponse.json({
          appointment: null,
          returned_to_tray: true,
        })
      }
    }

    // Cancelling a normal job parks it: off the calendar, into the tray, with
    // everything else about it intact until a new slot is chosen. Explicitly
    // passing park: false keeps the old behaviour of a plain cancelled block.
    const shouldPark =
      current.status !== nextStatus &&
      nextStatus === 'cancelled' &&
      !isRestorationVisit &&
      body.park !== false

    if (shouldPark) {
      await supabase
        .from('ops_appointments')
        .update({ parked_at: nowIso, updated_at: nowIso })
        .eq('id', id)
    }

    if (
      current.status !== nextStatus &&
      nextStatus === 'cancelled' &&
      body.notify_customer === true &&
      !isBatchMonthlyRecurring
    ) {
      cancellationNotifications =
        await sendAppointmentCancellationNotifications(supabase, id)
    }

    // Shared with the tech portal — see promoteInvoiceOnJobCompletion. The two
    // routes had separate copies and only this one billed the job.
    if (nextStatus === 'completed') {
      await promoteInvoiceOnJobCompletion(supabase, {
        appointmentId: id,
        userId: access.id,
        note: 'Job completed from operations',
      })
      await emailInvoiceOnJobCompletion(supabase, {
        appointmentId: id,
        previousStatus: current.status,
        skipCustomerCommunications,
        allowImmediateBilling:
          body.status === 'completed' &&
          !isJobTimeCorrection &&
          !completedAtExisting,
      })
    }

    return NextResponse.json({
      appointment: updated,
      lifecycle_notifications: lifecycleNotifications,
      cancellation_notifications: cancellationNotifications,
    })
  } catch (error) {
    console.error('[ops/appointments/:id][PATCH] Error:', error)
    const message =
      error &&
      typeof error === 'object' &&
      'message' in error &&
      typeof (error as { message: unknown }).message === 'string'
        ? (error as { message: string }).message
        : error instanceof Error
          ? error.message
          : 'Failed to update appointment'
    const isScheduleConflict = /overlap/i.test(message)
    return NextResponse.json(
      { error: isScheduleConflict ? message : 'Failed to update appointment' },
      { status: isScheduleConflict ? 409 : 500 },
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher'])
    const supabase = createAdminClient()
    const { id } = await params

    const { data: appointment, error: appointmentError } = await supabase
      .from('ops_appointments')
      .select(
        `
        id,
        appointment_date,
        start_time,
        ops_customers!ops_appointments_customer_id_fkey (
          full_name,
          first_name,
          email,
          phone,
          email_opt_out
        ),
        ops_service_addresses (
          street_1,
          city,
          state,
          zip_code
        )
      `,
      )
      .eq('id', id)
      .single()

    if (appointmentError) throw appointmentError

    const { data: appointmentOwner } = await supabase
      .from('ops_appointments')
      .select('customer_id')
      .eq('id', id)
      .maybeSingle()

    // Send cancellation notifications before deleting
    const customer = Array.isArray(appointment.ops_customers)
      ? appointment.ops_customers[0]
      : appointment.ops_customers
    const address = Array.isArray(appointment.ops_service_addresses)
      ? appointment.ops_service_addresses[0]
      : appointment.ops_service_addresses

    const notifyCustomer =
      request.nextUrl.searchParams.get('notify_customer') !== 'false'

    if (customer && notifyCustomer) {
      const firstName =
        customer.first_name || customer.full_name?.split(' ')[0] || 'there'
      const dateStr = appointment.appointment_date
      const addressStr = address ? `${address.street_1}, ${address.city}` : ''

      const smsBody = [
        `Hi ${firstName} — your Sasquatch Carpet Cleaning appointment`,
        dateStr ? ` on ${dateStr}` : '',
        addressStr ? ` at ${addressStr}` : '',
        ` has been cancelled.`,
        `\n\nTo rebook, visit sasquatchcarpet.com or call/text us at (719) 249-8791.`,
      ].join('')

      const notifications: Promise<unknown>[] = []

      if (customer.phone) {
        notifications.push(
          sendCustomerSMS(customer.phone, smsBody, undefined, 'job_cancelled'),
        )
      }

      const customerBlacklisted = customer.phone
        ? await isBlacklisted(customer.phone)
        : false

      if (customer.email && !customer.email_opt_out && !customerBlacklisted) {
        const resendKey = process.env.RESEND_API_KEY
        if (resendKey) {
          const resend = new Resend(resendKey)
          const fromEmail =
            process.env.OPS_EMAIL_FROM ||
            'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
          notifications.push(
            resend.emails.send({
              from: fromEmail,
              to: customer.email,
              subject:
                'Your Sasquatch Carpet Cleaning appointment has been cancelled',
              html: `
<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;">
  <h2 style="color:#16a34a;">Appointment Cancelled</h2>
  <p>Hi ${firstName},</p>
  <p>Your appointment${dateStr ? ` on <strong>${dateStr}</strong>` : ''}${addressStr ? ` at ${addressStr}` : ''} has been cancelled.</p>
  <p>We apologize for any inconvenience. To rebook, visit our website or give us a call.</p>
  <a href="https://sasquatchcarpet.com" style="display:inline-block;margin-top:16px;padding:10px 24px;background:#16a34a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Rebook Now</a>
  <p style="margin-top:20px;color:#6b7280;font-size:13px;">Questions? Call or text us at (719) 249-8791.</p>
</div>`,
            }),
          )
        }
      }

      await Promise.allSettled(notifications)
    }

    const { data: invoices, error: invoicesError } = await supabase
      .from('ops_invoices')
      .select('id')
      .eq('appointment_id', id)

    if (invoicesError) throw invoicesError

    const invoiceIds = (invoices || []).map((row) => row.id)
    if (invoiceIds.length > 0) {
      const { error: syncCleanupError } = await supabase
        .from('ops_quickbooks_sync_jobs')
        .delete()
        .eq('entity_type', 'invoice')
        .in('entity_id', invoiceIds)
      if (syncCleanupError) throw syncCleanupError
    }

    const { error: deleteError } = await supabase
      .from('ops_appointments')
      .delete()
      .eq('id', id)

    if (deleteError) throw deleteError

    // Drop the customer's queued QuickBooks push if this was their last
    // appointment. Deleting a test booking used to leave the customer row
    // queued forever with nothing behind it.
    if (appointmentOwner?.customer_id) {
      const { count: remainingAppointments } = await supabase
        .from('ops_appointments')
        .select('id', { count: 'exact', head: true })
        .eq('customer_id', appointmentOwner.customer_id)

      if (!remainingAppointments) {
        const { error: customerCleanupError } = await supabase
          .from('ops_quickbooks_sync_jobs')
          .delete()
          .eq('entity_type', 'customer')
          .eq('entity_id', appointmentOwner.customer_id)
          .in('status', ['pending', 'held', 'failed'])
        if (customerCleanupError) throw customerCleanupError
      }
    }

    return NextResponse.json({
      success: true,
      appointment_id: appointment.id,
    })
  } catch (error) {
    console.error('[ops/appointments/:id][DELETE] Error:', error)
    return NextResponse.json(
      { error: 'Failed to delete appointment' },
      { status: 500 },
    )
  }
}
