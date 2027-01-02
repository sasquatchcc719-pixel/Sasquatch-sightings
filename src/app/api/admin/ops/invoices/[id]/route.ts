import { serviceLineTotal } from '@/lib/ops/service-pricing'
import { validateReturningInvoiceEdit } from '@/lib/ops/gap-invoice-edit'
import { sortLineItems } from '@/lib/ops/line-item-order'
import {
  invoiceCatalogService,
  type InvoiceServiceLinks,
} from '@/lib/ops/service-photos'
import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { assertTechInvoiceAccess } from '@/lib/ops/tech-job-access'
import {
  voidQBInvoice,
  excludeCashInvoiceFromQuickBooks,
  queryPaidQBInvoiceTotals,
  resyncInvoiceToQuickBooks,
  syncAppointmentToQuickBooks,
} from '@/lib/quickbooks-api'
import { generateInvoicePDF } from '@/lib/ops/pdf/generate'
import { ensureInvoiceQuickBooksSyncJob } from '@/lib/ops/quickbooks-sync-jobs'
import {
  leadSourceUpdatePayload,
  normalizeLeadSourceForWrite,
} from '@/lib/server/lead-sources'
import { isBlacklisted } from '@/lib/blacklist'
import { MAX_FIELD_NOTE_LENGTH } from '@/lib/job-field-note'
import { loadCustomerTextHistory, type CustomerTextMessage } from '@/lib/ops/customer-text-history'
import { loadInvoicePaymentTexts } from '@/lib/ops/load-payment-texts'
import { settleOptionalInvoiceLookup } from '@/lib/ops/invoice-loading'
import { getRestorationBalanceCents } from '@/lib/ops/restoration-balance'
import { isRestorationDiscountAmount } from '@/lib/ops/restoration-discount'
import { syncRecordedInvoiceRevenue } from '@/lib/ops/revenue-from-invoice'
import {
  computePromoDiscountAmount,
  computeTieredDiscountAmount,
} from '@/lib/promo-discount'
import {
  captureAddOnBonusBaseline,
  isNewQualifyingServiceCategory,
  qualifyingAddOnCategory,
} from '@/lib/ops/add-on-bonuses'
import {
  invalidateGeocodeForAddressUpdate,
  queueGeocodeForStoredAddress,
} from '@/lib/ops/forward-geocode'

const OPTIONAL_INVOICE_LOOKUP_TIMEOUT_MS = 2_000

const INVOICE_SELECT = `
  *,
  ops_appointments (
    id,
    appointment_date,
    start_time,
    end_time,
    status,
    kind,
    restoration_project_id,
    visit_type,
    payment_status,
    gps_lat,
    gps_lng,
    quoted_total,
    internal_notes,
    ops_job_field_notes(note, updated_at),
    lead_source,
    lead_source_key,
    lead_source_detail,
    original_lead_source,
    assigned_staff:staff_users!ops_appointments_assigned_staff_user_id_fkey (
      id,
      display_name
    ),
    ops_customers!ops_appointments_customer_id_fkey (
      id,
      full_name,
      first_name,
      last_name,
      is_internal,
      business_name,
      email,
      phone
    ),
    ops_service_addresses (
      id,
      label,
      street_1,
      street_2,
      city,
      state,
      zip_code,
      latitude,
      longitude,
      geocoded_at,
      geocode_source,
      gate_code,
      notes
    ),
    ops_job_photos (
      id,
      storage_path,
      public_url,
      label,
      watermarked,
      source,
      uploaded_by_label,
      original_filename,
      created_at
    )
  ),
  ops_invoice_line_items (
    id,
    appointment_line_item_id,
    service_catalog_item_id,
    description,
    quantity,
    unit_price,
    line_total,
    excluded_at,
    excluded_reason,
    excluded_original_total,
    sort_order,
    created_at,
    service_catalog_items(name, slug, category), ops_appointment_line_items(service_catalog_items(name, slug, category))
  )
`

async function loadCustomerMessages(
  supabase: ReturnType<typeof createAdminClient>,
  invoice: unknown,
): Promise<CustomerTextMessage[]> {
  try {
    const inv = invoice as {
      ops_appointments?:
        | { ops_customers?: { id?: string } | { id?: string }[] }
        | { ops_customers?: { id?: string } | { id?: string }[] }[]
        | null
    }
    const appt = Array.isArray(inv.ops_appointments)
      ? inv.ops_appointments[0]
      : inv.ops_appointments
    const customer = appt
      ? Array.isArray(appt.ops_customers)
        ? appt.ops_customers[0]
        : appt.ops_customers
      : null
    const customerId = customer?.id
    if (!customerId) return []

    return await loadCustomerTextHistory(supabase, customerId, { limits: { conversations: 5, messages: 50 } })
  } catch (messageError) {
    console.error(
      '[ops/invoices/:id][GET] Failed to load customer messages:',
      messageError,
    )
    return []
  }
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
      'tech',
    ])
    const supabase = createAdminClient()
    const { id } = await params
    await assertTechInvoiceAccess(supabase, access, id)

    const { data, error } = await supabase
      .from('ops_invoices')
      .select(INVOICE_SELECT)
      .eq('id', id)
      .single()

    if (error) throw error

    const appointment = Array.isArray(data.ops_appointments)
      ? data.ops_appointments[0]
      : data.ops_appointments
    const restorationProjectId = appointment?.restoration_project_id
    const [customerMessagesResult, paymentTextsResult, restoration] = await Promise.all([
      settleOptionalInvoiceLookup(
        loadCustomerMessages(supabase, data),
        [],
        OPTIONAL_INVOICE_LOOKUP_TIMEOUT_MS,
      ),
      settleOptionalInvoiceLookup(
        loadInvoicePaymentTexts(supabase, id),
        [],
        OPTIONAL_INVOICE_LOOKUP_TIMEOUT_MS,
      ),
      restorationProjectId
        ? getRestorationBalanceCents(supabase, restorationProjectId)
        : null,
    ])

    if (
      customerMessagesResult.outcome !== 'complete' ||
      paymentTextsResult.outcome !== 'complete'
    ) {
      console.warn('[ops/invoices/:id][GET] Optional history incomplete', {
        invoiceId: id,
        customerMessages: customerMessagesResult.outcome,
        paymentTexts: paymentTextsResult.outcome,
      })
    }

    return NextResponse.json({
      invoice: {
        ...data,
        ...(restoration && {
          restoration_billing: {
            discount_amount: restoration.discountAmount,
            deductible_credit: restoration.deductibleCredit,
            balance_cents: restoration.balanceCents,
            paid_cents: restoration.paidCents,
            can_edit_discount:
              access.role !== 'tech' && access.role !== 'marketing' &&
              ['draft', 'ready', 'pending', 'sent'].includes(data.status) &&
              ['unpaid', 'partial'].includes(data.payment_status) &&
              (restoration.balanceCents > 0 || restoration.paidCents === 0),
          },
        }),
        ops_invoice_line_items: sortLineItems<
          InvoiceServiceLinks & { description: string }
        >(data.ops_invoice_line_items || []).map(
          (item: InvoiceServiceLinks & { description: string }) => ({
            ...item,
            photo_service: invoiceCatalogService(item),
          }),
        ),
      },
      customerMessages: customerMessagesResult.value,
      paymentTexts: paymentTextsResult.value,
    })
  } catch (error) {
    console.error('[ops/invoices/:id][GET] Error:', error)
    return NextResponse.json(
      { error: 'Failed to load invoice' },
      { status: 500 },
    )
  }
}

async function saveJobFieldNote(
  supabase: ReturnType<typeof createAdminClient>,
  invoiceId: string,
  fieldNote: unknown,
) {
  const { note, expectedUpdatedAt } = (fieldNote ?? {}) as {
    note?: unknown
    expectedUpdatedAt?: unknown
  }
  if (
    typeof note !== 'string' ||
    note.length > MAX_FIELD_NOTE_LENGTH ||
    (expectedUpdatedAt !== null &&
      (typeof expectedUpdatedAt !== 'string' ||
        !Number.isFinite(Date.parse(expectedUpdatedAt))))
  ) {
    return NextResponse.json({ error: 'Invalid job field note' }, { status: 400 })
  }

  const { data: invoice, error: invoiceError } = await supabase
    .from('ops_invoices')
    .select('appointment_id')
    .eq('id', invoiceId)
    .maybeSingle()
  if (invoiceError) throw invoiceError
  if (!invoice?.appointment_id) {
    return NextResponse.json({ error: 'Appointment not found' }, { status: 404 })
  }

  const content = note.trim()
  const versionTime = expectedUpdatedAt ? Date.parse(expectedUpdatedAt) + 1 : 0
  const table = supabase.from('ops_job_field_notes')
  const fields = {
    note: content,
    updated_at: new Date(Math.max(Date.now(), versionTime)).toISOString(),
  }
  const mutation = expectedUpdatedAt
    ? table
        .update(fields)
        .eq('appointment_id', invoice.appointment_id)
        .eq('updated_at', expectedUpdatedAt)
    : table.upsert(
        { appointment_id: invoice.appointment_id, ...fields },
        { onConflict: 'appointment_id', ignoreDuplicates: true },
      )
  const { data, error } = await mutation.select('note, updated_at').maybeSingle()
  if (error) throw error
  if (data) return NextResponse.json({ fieldNote: data })

  // A retry can arrive after the first write succeeded but its response was lost.
  const { data: latest, error: latestError } = await table
    .select('note, updated_at')
    .eq('appointment_id', invoice.appointment_id)
    .maybeSingle()
  if (latestError) throw latestError
  if (latest?.note === content) return NextResponse.json({ fieldNote: latest })

  return NextResponse.json(
    {
      error:
        'This note changed elsewhere. Copy your draft and reload the invoice before saving.',
    },
    { status: 409 },
  )
}

async function saveRestorationDiscount(
  supabase: ReturnType<typeof createAdminClient>,
  invoiceId: string,
  role: string,
  body: Record<string, unknown>,
) {
  if (!['admin', 'owner', 'dispatcher'].includes(role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const verifyQuickBooks = body.restoration_quickbooks_discount_amount !== undefined
  const amount = verifyQuickBooks
    ? body.restoration_quickbooks_discount_amount
    : body.restoration_discount_amount
  if (Object.keys(body).length !== 1 || !isRestorationDiscountAmount(amount)) {
    return NextResponse.json(
      { error: 'Enter a nonnegative dollar discount with up to two decimal places and save it separately.' },
      { status: 400 },
    )
  }

  let quickBooksProof: { p_quickbooks_invoice_id: string; p_quickbooks_paid_cents: number } | undefined
  if (verifyQuickBooks) {
    const { data: linked, error } = await supabase
      .from('ops_invoices')
      .select('quickbooks_invoice_id, ops_appointments(restoration_project_id)')
      .eq('id', invoiceId)
      .maybeSingle()
    if (error) throw error
    const appointment = Array.isArray(linked?.ops_appointments)
      ? linked.ops_appointments[0]
      : linked?.ops_appointments
    const quickBooksId = linked?.quickbooks_invoice_id
    if (!quickBooksId || !appointment?.restoration_project_id) {
      return NextResponse.json({ error: 'This final restoration invoice has no linked QuickBooks invoice.' }, { status: 409 })
    }
    const paidTotals = await queryPaidQBInvoiceTotals([quickBooksId])
    const paidCents = paidTotals.get(quickBooksId)
    if (paidCents === undefined) {
      return NextResponse.json({ error: 'QuickBooks has no confirmed full payment for this invoice.' }, { status: 409 })
    }
    quickBooksProof = { p_quickbooks_invoice_id: quickBooksId, p_quickbooks_paid_cents: paidCents }
  }

  const { data: invoice, error } = await supabase
    .rpc('save_restoration_invoice_discount', {
      p_invoice_id: invoiceId,
      p_amount: amount,
      ...quickBooksProof,
    })
    .single<{
      status: string
      payment_method: string | null
      quickbooks_invoice_id: string | null
    }>()
  if (error) {
    const status = { '22023': 400, '23000': 409, P0002: 404 }[error.code]
    if (!status) throw error
    return NextResponse.json({ error: error.message }, { status })
  }

  let warning: string | undefined
  if (!verifyQuickBooks && invoice.payment_method !== 'cash' && invoice.status !== 'draft') {
    try {
      if (invoice.quickbooks_invoice_id) {
        await resyncInvoiceToQuickBooks(invoiceId)
      } else {
        await ensureInvoiceQuickBooksSyncJob(supabase, invoiceId)
      }
    } catch (syncError) {
      console.error('[ops/invoices/:id][PATCH] Restoration discount QuickBooks sync:', syncError)
      warning = 'Discount saved. QuickBooks sync needs review.'
    }
  }
  return NextResponse.json({ invoice, warning })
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
    const body = await request.json()
    await assertTechInvoiceAccess(supabase, access, id)

    if (body?.restoration_discount_amount !== undefined || body?.restoration_quickbooks_discount_amount !== undefined) {
      return await saveRestorationDiscount(supabase, id, access.role, body)
    }

    if (body?.fieldNote !== undefined) {
      if (Object.keys(body).length !== 1) {
        return NextResponse.json(
          { error: 'Save the job field note separately' },
          { status: 400 },
        )
      }
      return await saveJobFieldNote(supabase, id, body.fieldNote)
    }

    if (
      access.role === 'tech' &&
      (body.customer !== undefined ||
        body.address !== undefined ||
        body.appointment !== undefined)
    ) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }

    const { data: current, error: currentError } = await supabase
      .from('ops_invoices')
      .select(
        `
          *,
          ops_appointments (kind, restoration_project_id),
          ops_invoice_line_items (
            id,
            appointment_line_item_id,
            service_catalog_item_id,
            description,
            quantity,
            unit_price,
            line_total,
            excluded_at
          )
        `,
      )
      .eq('id', id)
      .single()

    if (currentError) throw currentError
    const reportingAppointment = Array.isArray(current.ops_appointments)
      ? current.ops_appointments[0]
      : current.ops_appointments
    const restorationInvoice = Boolean(reportingAppointment?.restoration_project_id)
    if (restorationInvoice && Object.keys(body).some((key) =>
      ['line_items', 'clear_line_items', 'discount_amount', 'promo_code'].includes(key) ||
      key.startsWith('percentage_discount_'),
    )) {
      return NextResponse.json(
        { error: 'Restoration charges are locked. Use Save Discount to change the dollar discount.' },
        { status: 409 },
      )
    }

    try {
      await validateReturningInvoiceEdit(supabase, current, body)
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Invalid returning-customer offer edit',
        },
        { status: 400 },
      )
    }

    // ── Customer / address inline edits ──────────────────────
    if (body.customer || body.address) {
      const { data: appt } = await supabase
        .from('ops_appointments')
        .select('customer_id, service_address_id')
        .eq('id', current.appointment_id)
        .single()

      if (appt) {
        if (body.customer && typeof body.customer === 'object') {
          const c = body.customer
          const cu: Record<string, unknown> = {}
          if (c.first_name !== undefined) cu.first_name = c.first_name
          if (c.last_name !== undefined) cu.last_name = c.last_name
          if (c.full_name !== undefined) {
            cu.full_name = c.full_name
          } else if (c.first_name !== undefined || c.last_name !== undefined) {
            cu.full_name =
              [c.first_name, c.last_name].filter(Boolean).join(' ') ||
              'Customer'
          }
          if (c.business_name !== undefined) cu.business_name = c.business_name
          if (c.email !== undefined) cu.email = c.email || null
          if (c.phone !== undefined) cu.phone = c.phone
          if (c.notes !== undefined) cu.notes = c.notes || null
          if (Object.keys(cu).length > 0) {
            cu.updated_at = new Date().toISOString()
            await supabase
              .from('ops_customers')
              .update(cu)
              .eq('id', appt.customer_id)
          }
        }

        if (body.address && typeof body.address === 'object') {
          const a = body.address
          const au: Record<string, unknown> = {}
          if (a.street_1 !== undefined) au.street_1 = a.street_1
          if (a.street_2 !== undefined) au.street_2 = a.street_2 || null
          if (a.city !== undefined) au.city = a.city
          if (a.state !== undefined) au.state = a.state
          if (a.zip_code !== undefined) au.zip_code = a.zip_code
          if (a.gate_code !== undefined) au.gate_code = a.gate_code || null
          if (a.notes !== undefined) au.notes = a.notes || null
          if (Object.keys(au).length > 0) {
            const locationChanged = invalidateGeocodeForAddressUpdate(au)
            au.updated_at = new Date().toISOString()
            const { error: addressError } = await supabase
              .from('ops_service_addresses')
              .update(au)
              .eq('id', appt.service_address_id)
            if (addressError) throw addressError
            if (locationChanged && appt.service_address_id) {
              await queueGeocodeForStoredAddress(
                supabase,
                appt.service_address_id,
              )
            }
          }
        }

        if (body.appointment && typeof body.appointment === 'object') {
          const apu: Record<string, unknown> = {}
          if (
            body.appointment.lead_source !== undefined ||
            body.appointment.lead_source_key !== undefined
          ) {
            const normalizedLeadSource = await normalizeLeadSourceForWrite({
              supabase,
              sourceKey: body.appointment.lead_source_key,
              legacyValue: body.appointment.lead_source,
              detail: body.appointment.lead_source_detail,
              requireActive: true,
              requirePublic: false,
              allowMissingDetail: true,
            })
            if (!normalizedLeadSource.ok) {
              return NextResponse.json(
                { error: normalizedLeadSource.error },
                { status: 400 },
              )
            }
            Object.assign(
              apu,
              leadSourceUpdatePayload(normalizedLeadSource.source),
            )
          }
          if (body.appointment.internal_notes !== undefined) {
            apu.internal_notes =
              String(body.appointment.internal_notes || '').trim() || null
          }
          if (Object.keys(apu).length > 0) {
            apu.updated_at = new Date().toISOString()
            await supabase
              .from('ops_appointments')
              .update(apu)
              .eq('id', current.appointment_id)
          }
        }
      }
    }

    const bonusBaseline =
      access.role === 'tech' && current.appointment_id
        ? await captureAddOnBonusBaseline(supabase, current.appointment_id)
        : []
    const existingInvoiceLines = current.ops_invoice_line_items || []
    const existingDbIds = existingInvoiceLines.map((l: { id: string }) => l.id)
    const lineItemsInBody = Object.prototype.hasOwnProperty.call(
      body,
      'line_items',
    )
    const lineItemsPayload = Array.isArray(body.line_items)
      ? body.line_items
      : []
    const dangerousEmpty =
      lineItemsInBody &&
      lineItemsPayload.length === 0 &&
      existingDbIds.length > 0 &&
      body.clear_line_items !== true

    if (!lineItemsInBody || dangerousEmpty) {
      if (dangerousEmpty) {
        console.warn(
          '[ops/invoices/:id][PATCH] Ignored empty line_items to prevent wiping invoice lines',
        )
      }
    } else {
      const lineItems = lineItemsPayload
      let technicianBonusRate = 0
      if (access.role === 'tech' && access.staff?.id) {
        const { data: technician, error: technicianError } = await supabase
          .from('staff_users')
          .select('add_on_bonus_rate')
          .eq('id', access.staff.id)
          .single()
        if (technicianError) throw technicianError
        technicianBonusRate = Number(technician.add_on_bonus_rate || 0)
      }

      const submittedRealIds = lineItems
        .map((i: { id?: string }) => String(i.id || ''))
        .filter((lid: string) => !lid.startsWith('new-') && lid.length > 0)
      const idsToDelete = existingDbIds.filter(
        (dbId: string) => !submittedRealIds.includes(dbId),
      )
      if (idsToDelete.length > 0) {
        // Remove the appointment line items too. Leaving them orphaned would
        // keep the fiber gate asking to identify a rug that is no longer on
        // the invoice.
        const orphanedAppointmentLineIds = existingInvoiceLines
          .filter((line: { id: string }) => idsToDelete.includes(line.id))
          .map(
            (line: { appointment_line_item_id: string | null }) =>
              line.appointment_line_item_id,
          )
          .filter((v: string | null): v is string => Boolean(v))

        const { error: deleteError } = await supabase
          .from('ops_invoice_line_items')
          .delete()
          .in('id', idsToDelete)
        if (deleteError) throw deleteError

        if (orphanedAppointmentLineIds.length > 0) {
          const { error: apptDeleteError } = await supabase
            .from('ops_appointment_line_items')
            .delete()
            .in('id', orphanedAppointmentLineIds)
          if (apptDeleteError) throw apptDeleteError
        }
      }

      for (const [sortOrder, item] of lineItems.entries()) {
        const lineId = String(item.id || '').trim()
        const description = String(item.description || '').trim()
        const unitPrice = Number(item.unit_price || 0)
        const quantity = Number(item.quantity || 1)
        const lineTotal = Number(
          serviceLineTotal(item, quantity, unitPrice).toFixed(2),
        )
        const serviceCatalogItemId = String(
          item.service_catalog_item_id || '',
        ).trim()

        const isNew = !lineId || lineId.startsWith('new-')

        if (isNew) {
          let catalogService: {
            id: string
            name: string
            category: string | null
          } | null = null
          if (serviceCatalogItemId) {
            const { data, error: catalogError } = await supabase
              .from('service_catalog_items')
              .select('id, name, category')
              .eq('id', serviceCatalogItemId)
              .eq('is_active', true)
              .maybeSingle()
            if (catalogError) throw catalogError
            if (!data) {
              return NextResponse.json(
                { error: 'Selected service is no longer available' },
                { status: 400 },
              )
            }
            catalogService = data
          }

          const bonusCategory = qualifyingAddOnCategory(
            catalogService?.category,
            catalogService?.name || description,
          )
          const qualifiesForBonus = Boolean(
            access.role === 'tech' &&
            access.staff?.id &&
            technicianBonusRate > 0 &&
            serviceCatalogItemId &&
            isNewQualifyingServiceCategory(bonusCategory, bonusBaseline),
          )

          // Give the new line a real appointment line item. Without one it is
          // invisible to anything that reads the appointment — including the
          // fiber-check gate, which would let a rug added here reach a wet
          // clean with no identification at all.
          let appointmentLineItemId: string | null = null
          if (current.appointment_id) {
            const { data: apptLine, error: apptLineError } = await supabase
              .from('ops_appointment_line_items')
              .insert({
                sort_order: sortOrder,
                appointment_id: current.appointment_id,
                service_catalog_item_id: catalogService?.id || null,
                name_snapshot: description,
                quantity,
                unit_price: unitPrice,
                line_total: lineTotal,
                duration_minutes: 60,
                buffer_minutes: 0,
                add_on_bonus_staff_user_id: qualifiesForBonus
                  ? access.staff?.id
                  : null,
                add_on_bonus_category: qualifiesForBonus ? bonusCategory : null,
                add_on_bonus_rate: qualifiesForBonus
                  ? technicianBonusRate
                  : null,
              })
              .select('id')
              .single()
            if (apptLineError) throw apptLineError
            appointmentLineItemId = apptLine.id
          }

          const { error: insertError } = await supabase
            .from('ops_invoice_line_items')
            .insert({
              sort_order: sortOrder,
              invoice_id: id,
              appointment_line_item_id: appointmentLineItemId,
              service_catalog_item_id: catalogService?.id || null,
              description,
              quantity,
              unit_price: unitPrice,
              line_total: lineTotal,
            })
          if (insertError) throw insertError
        } else {
          const existingLine = existingInvoiceLines.find(
            (line: {
              id: string
              appointment_line_item_id: string | null
              excluded_at?: string | null
            }) => line.id === lineId,
          )
          if (!existingLine) continue

          // Excluded work stays at zero. The editor may still be showing the
          // original price if the screen has not reloaded since the item was
          // removed, and writing that back would silently re-bill a rug we
          // told the customer we could not clean.
          if (existingLine.excluded_at) {
            const { error: orderError } = await supabase
              .from('ops_invoice_line_items')
              .update({ sort_order: sortOrder })
              .eq('id', lineId)
            if (orderError) throw orderError
            if (existingLine.appointment_line_item_id) {
              const { error: linkedOrderError } = await supabase
                .from('ops_appointment_line_items')
                .update({ sort_order: sortOrder })
                .eq('id', existingLine.appointment_line_item_id)
              if (linkedOrderError) throw linkedOrderError
            }
            continue
          }

          const { error: invoiceLineError } = await supabase
            .from('ops_invoice_line_items')
            .update({
              sort_order: sortOrder,
              description,
              quantity,
              unit_price: unitPrice,
              line_total: lineTotal,
            })
            .eq('id', lineId)
          if (invoiceLineError) throw invoiceLineError

          if (existingLine.appointment_line_item_id) {
            const { error: appointmentLineError } = await supabase
              .from('ops_appointment_line_items')
              .update({
                sort_order: sortOrder,
                name_snapshot: description,
                // Without the quantity the appointment row kept the old count
                // beside the new line_total — "1 room" charged at the price of
                // two — and anything that recomputed from quantity silently
                // moved the job total.
                quantity,
                unit_price: unitPrice,
                line_total: lineTotal,
              })
              .eq('id', existingLine.appointment_line_item_id)
            if (appointmentLineError) throw appointmentLineError
          }
        }
      }
    }

    const { data: refreshedLines, error: refreshedLinesError } = await supabase
      .from('ops_invoice_line_items')
      .select('*')
      .eq('invoice_id', id)

    if (refreshedLinesError) throw refreshedLinesError

    const subtotal = restorationInvoice ? Number(current.subtotal) : (refreshedLines || []).reduce(
      (sum, item) => sum + Number(item.line_total || 0),
      0,
    )
    const promoCodeInBody = Object.prototype.hasOwnProperty.call(
      body,
      'promo_code',
    )
    const requestedPromoCode = promoCodeInBody
      ? String(body.promo_code || '')
          .toUpperCase()
          .trim()
      : ''
    let currentDiscountMetadata =
      current.discount_metadata &&
      typeof current.discount_metadata === 'object' &&
      !Array.isArray(current.discount_metadata)
        ? (current.discount_metadata as Record<string, unknown>)
        : {}
    const currentPromo =
      currentDiscountMetadata.promo &&
      typeof currentDiscountMetadata.promo === 'object' &&
      !Array.isArray(currentDiscountMetadata.promo)
        ? (currentDiscountMetadata.promo as Record<string, unknown>)
        : null
    const currentPromoCode = String(currentPromo?.code || '')
      .toUpperCase()
      .trim()
    if (promoCodeInBody && requestedPromoCode !== 'TF35') {
      currentDiscountMetadata = { ...currentDiscountMetadata }
      delete currentDiscountMetadata.gap_offer
      delete currentDiscountMetadata.returning_offer
    }
    let discountAmount =
      body.discount_amount !== undefined
        ? Math.max(0, Number(body.discount_amount || 0))
        : Number(current.discount_amount || 0)
    let discountMetadata: Record<string, unknown> = currentDiscountMetadata
    let promoCodeIdToIncrement: string | null = null

    if (requestedPromoCode === 'TF35' && currentPromoCode !== 'TF35')
      return NextResponse.json(
        {
          error:
            'TF35 requires its approved gap-offer booking or private returning-customer offer context.',
        },
        { status: 400 },
      )
    if (promoCodeInBody) {
      if (!requestedPromoCode) {
        discountMetadata = { ...currentDiscountMetadata }
        delete discountMetadata.promo
        if (
          current.discount_metadata?.gap_offer ||
          current.discount_metadata?.returning_offer
        ) {
          delete discountMetadata.gap_offer
          discountAmount = 0
        }
      } else {
        const { data: promo, error: promoError } = await supabase
          .from('promo_codes')
          .select(
            'id, code, discount_type, discount_amount, active, expires_at, max_uses, use_count',
          )
          .eq('code', requestedPromoCode)
          .maybeSingle()

        if (promoError) throw promoError
        if (!promo) {
          return NextResponse.json(
            { error: `Coupon code "${requestedPromoCode}" was not found.` },
            { status: 400 },
          )
        }

        const alreadyApplied = requestedPromoCode === currentPromoCode
        if (!alreadyApplied && !promo.active) {
          return NextResponse.json(
            { error: `Coupon code "${requestedPromoCode}" is not active.` },
            { status: 400 },
          )
        }
        if (
          !alreadyApplied &&
          promo.expires_at &&
          new Date(promo.expires_at) < new Date()
        ) {
          return NextResponse.json(
            { error: `Coupon code "${requestedPromoCode}" has expired.` },
            { status: 400 },
          )
        }
        if (
          !alreadyApplied &&
          promo.max_uses !== null &&
          promo.use_count >= promo.max_uses
        ) {
          return NextResponse.json(
            {
              error: `Coupon code "${requestedPromoCode}" has reached its usage limit.`,
            },
            { status: 400 },
          )
        }

        if (
          requestedPromoCode === 'TF35' &&
          (currentDiscountMetadata.gap_offer ||
            currentDiscountMetadata.returning_offer)
        ) {
          discountAmount = 35
        } else if (promo.discount_type === 'tiered') {
          const { data: tiers, error: tiersError } = await supabase
            .from('promo_code_tiers')
            .select('min_spend, discount_amount')
            .eq('promo_code_id', promo.id)
          if (tiersError) throw tiersError
          discountAmount = computeTieredDiscountAmount(
            subtotal,
            (tiers || []).map((tier) => ({
              min_spend: Number(tier.min_spend),
              discount_amount: Number(tier.discount_amount),
            })),
          )
        } else {
          discountAmount = computePromoDiscountAmount(
            subtotal,
            String(promo.discount_type),
            Number(promo.discount_amount),
          )
        }

        if (discountAmount <= 0) {
          return NextResponse.json(
            {
              error: `The current $${subtotal.toFixed(2)} subtotal does not qualify for coupon code "${requestedPromoCode}".`,
            },
            { status: 400 },
          )
        }

        discountAmount = Number(discountAmount.toFixed(2))
        discountMetadata = {
          ...currentDiscountMetadata,
          promo: {
            code: promo.code,
            type: promo.discount_type,
            amount: discountAmount,
            applied_subtotal: Number(subtotal.toFixed(2)),
          },
        }
        if (!alreadyApplied) promoCodeIdToIncrement = promo.id
      }
    }
    const percentageDiscountAmount =
      body.percentage_discount_amount !== undefined
        ? Math.max(0, Number(body.percentage_discount_amount || 0))
        : Number(current.percentage_discount_amount || 0)
    const total = restorationInvoice ? Number(current.total) : Number(
      (
        subtotal -
        discountAmount -
        percentageDiscountAmount +
        Number(current.minimum_charge_adjustment || 0) +
        Number(current.tax_amount || 0)
      ).toFixed(2),
    )

    const { data: invoice, error: invoiceError } = await supabase
      .from('ops_invoices')
      .update({
        ...(!restorationInvoice && {
          subtotal: Number(subtotal.toFixed(2)),
          total,
          discount_amount: discountAmount,
          discount_metadata: discountMetadata,
          percentage_discount_amount: percentageDiscountAmount,
          percentage_discount_label:
            body.percentage_discount_label !== undefined
              ? body.percentage_discount_label
              : current.percentage_discount_label,
          percentage_discount_percent:
            body.percentage_discount_percent !== undefined
              ? Math.max(0, Number(body.percentage_discount_percent || 0))
              : Number(current.percentage_discount_percent || 0),
          percentage_discount_scope:
            body.percentage_discount_scope !== undefined
              ? body.percentage_discount_scope
              : current.percentage_discount_scope,
        }),
        ...(!restorationInvoice || body.status !== undefined
          ? { status: body.status !== undefined ? String(body.status) : current.status }
          : {}),
        ...(!restorationInvoice || body.payment_status !== undefined || body.status === 'paid'
          ? { payment_status: body.payment_status ?? (body.status === 'paid' ? 'paid' : current.payment_status) }
          : {}),
        ...(!restorationInvoice || body.payment_method !== undefined
          ? { payment_method: body.payment_method !== undefined ? body.payment_method : current.payment_method }
          : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single()

    if (invoiceError) throw invoiceError

    if (!restorationInvoice) {
      await syncRecordedInvoiceRevenue(supabase, {
        invoiceId: id,
        invoiceTotal: total,
        kind: reportingAppointment?.kind,
      })
    }

    if (promoCodeIdToIncrement) {
      const { error: promoCountError } = await supabase.rpc(
        'increment_promo_use_count',
        { promo_id: promoCodeIdToIncrement },
      )
      if (promoCountError) {
        console.error(
          '[ops/invoices/:id][PATCH] Promo use_count increment failed:',
          promoCountError,
        )
      }
    }

    const requestedPaymentUpdate =
      body.payment_status !== undefined || body.status === 'paid'
    if (current.appointment_id && requestedPaymentUpdate) {
      const { error: appointmentPaymentError } = await supabase
        .from('ops_appointments')
        .update({
          payment_status: invoice.payment_status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', current.appointment_id)
      if (appointmentPaymentError) throw appointmentPaymentError
    }

    const isBeingMarkedPaid =
      body.status === 'paid' && current.status !== 'paid'
    const method = body.payment_method || current.payment_method

    // NOTE: Marking an invoice paid in the app no longer records a payment in
    // QuickBooks. The payment-method selection is an internal record only;
    // invoices stay open/unpaid in QB so Charles reconciles payments there.
    // (Cash is still handled separately below — it's kept out of QB entirely.)

    // Cash cleanup must also run when a previously paid invoice is corrected
    // to cash, or when QBO finished creating it after the original paid save.
    if (
      invoice.payment_method === 'cash' &&
      (await excludeCashInvoiceFromQuickBooks(supabase, id))
    ) {
      invoice.quickbooks_invoice_id = null
      invoice.sync_status = 'held'
    }

    if (current.appointment_id && !restorationInvoice) {
      const { error: appointmentError } = await supabase
        .from('ops_appointments')
        .update({
          quoted_total:
            discountMetadata.gap_offer || discountMetadata.returning_offer
              ? total
              : Number(subtotal.toFixed(2)),
          updated_at: new Date().toISOString(),
        })
        .eq('id', current.appointment_id)

      if (appointmentError) throw appointmentError
    }

    if (
      current.appointment_id &&
      !invoice.quickbooks_invoice_id &&
      invoice.payment_method !== 'cash'
    ) {
      await ensureInvoiceQuickBooksSyncJob(supabase, id)
      void syncAppointmentToQuickBooks(current.appointment_id).catch((qbErr) =>
        console.error('[ops/invoices/:id][PATCH] QB sync:', qbErr),
      )
    }

    const lineOrDiscountChanged =
      (lineItemsInBody && !dangerousEmpty) ||
      body.discount_amount !== undefined ||
      body.percentage_discount_amount !== undefined
    if (
      current.quickbooks_invoice_id &&
      lineOrDiscountChanged &&
      !isBeingMarkedPaid &&
      invoice.status !== 'paid'
    ) {
      void resyncInvoiceToQuickBooks(id).catch((qbErr) =>
        console.error('[ops/invoices/:id][PATCH] QB invoice resync:', qbErr),
      )
    }

    // Auto-send PDF receipt when a job is marked paid (skip batch-invoice clients)
    if (isBeingMarkedPaid && current.appointment_id) {
      void (async () => {
        try {
          // Check if this appointment belongs to a batch-invoiced recurring template
          const { data: apptRow } = await supabase
            .from('ops_appointments')
            .select(
              `
              appointment_date,
              recurring_template_id,
              ops_recurring_templates ( invoice_mode ),
              ops_customers!ops_appointments_customer_id_fkey ( full_name, business_name, email, phone, email_opt_out ),
              ops_service_addresses ( street_1, city, state, zip_code )
            `,
            )
            .eq('id', current.appointment_id)
            .single()

          const templateMode = (
            apptRow?.ops_recurring_templates as { invoice_mode?: string } | null
          )?.invoice_mode
          const isBatchClient = templateMode === 'batch_monthly'
          if (isBatchClient) return

          const rawCustomer = apptRow?.ops_customers
          const customer = Array.isArray(rawCustomer)
            ? rawCustomer[0]
            : rawCustomer
          const customerEmail = customer?.email ?? null
          if (!customerEmail) return
          if (
            customer?.email_opt_out === true ||
            (customer?.phone && (await isBlacklisted(customer.phone)))
          ) {
            return
          }

          const customerName =
            customer?.business_name || customer?.full_name || 'Valued Customer'

          const rawAddress = apptRow?.ops_service_addresses
          const address = Array.isArray(rawAddress) ? rawAddress[0] : rawAddress
          const serviceAddress = address
            ? `${address.street_1}, ${address.city}, ${address.state} ${address.zip_code}`
            : ''

          // Fetch refreshed line items for the receipt PDF
          const { data: receiptLines } = await supabase
            .from('ops_invoice_line_items')
            .select(
              'sort_order, created_at, id, description, quantity, unit_price, line_total, service_catalog_items(name, slug, category), ops_appointment_line_items(service_catalog_items(name, slug, category))',
            )
            .eq('invoice_id', id)

          const lineItems = sortLineItems(receiptLines || [])

          const pdfBuffer = await generateInvoicePDF({
            invoiceId: id,
            isPaid: true,
            paymentMethod: method,
            customerName,
            serviceAddress,
            serviceDate: apptRow?.appointment_date ?? '',
            lineItems,
            discountAmount: Number(invoice.discount_amount || 0) + Number(invoice.percentage_discount_amount || 0),
            discountLabel:
              currentPromoCode === 'TF35'
                ? 'TF35 · Tomorrow Fill offer'
                : currentPromoCode
                  ? `Promo · ${currentPromoCode}`
                  : null,
            subtotal: Number(invoice.subtotal),
            total: Number(invoice.total),
          })

          const resendKey = process.env.RESEND_API_KEY
          if (!resendKey) return

          const resend = new Resend(resendKey)
          const fromEmail =
            process.env.OPS_EMAIL_FROM ||
            'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
          const shortRef = `INV-${id.replace(/-/g, '').slice(-6).toUpperCase()}`

          await resend.emails.send({
            from: fromEmail,
            to: customerEmail,
            subject: `Payment received — thank you, ${customerName.split(' ')[0]}!`,
            html: `
              <div style="font-family:Arial,sans-serif;max-width:520px;margin:32px auto;color:#111827;">
                <div style="background:#16a34a;padding:20px 28px;border-radius:8px 8px 0 0;">
                  <h1 style="margin:0;color:#fff;font-size:20px;">Sasquatch Carpet Cleaning</h1>
                  <p style="margin:4px 0 0;color:#bbf7d0;font-size:13px;">Payment Confirmed</p>
                </div>
                <div style="border:1px solid #e5e7eb;border-top:none;padding:24px 28px;border-radius:0 0 8px 8px;">
                  <p style="margin:0 0 12px;font-size:15px;">Hi ${customerName.split(' ')[0]},</p>
                  <p style="margin:0 0 20px;font-size:14px;color:#374151;">
                    We've received your payment of <strong>$${Number(invoice.total).toFixed(2)}</strong>. Your receipt is attached to this email as a PDF for your records.
                  </p>
                  <p style="margin:0;font-size:13px;color:#6b7280;">
                    Thank you for choosing Sasquatch Carpet Cleaning! We hope to see you again.
                  </p>
                </div>
              </div>`,
            attachments: pdfBuffer
              ? [{ filename: `${shortRef}-receipt.pdf`, content: pdfBuffer }]
              : undefined,
          })
        } catch (receiptErr) {
          console.error(
            '[ops/invoices/:id][PATCH] Receipt email failed:',
            receiptErr,
          )
        }
      })()
    }

    return NextResponse.json({
      invoice: {
        ...invoice,
        ops_invoice_line_items: sortLineItems(
          invoice.ops_invoice_line_items || [],
        ),
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized') {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
    }
    console.error('[ops/invoices/:id][PATCH] Error:', error)
    return NextResponse.json(
      { error: 'Failed to update invoice' },
      { status: 500 },
    )
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher'])
    const supabase = createAdminClient()
    const { id } = await params

    const { data: current, error: currentError } = await supabase
      .from('ops_invoices')
      .select('id, appointment_id, quickbooks_invoice_id')
      .eq('id', id)
      .single()

    if (currentError) throw currentError

    // Void the invoice in QuickBooks if it was synced
    if (current?.quickbooks_invoice_id) {
      try {
        await voidQBInvoice(current.quickbooks_invoice_id)
      } catch (qbErr) {
        console.error('[ops/invoices/:id][DELETE] QB void failed:', qbErr)
        // Don't block the delete if QB void fails
      }
    }

    const { error: deleteError } = await supabase
      .from('ops_invoices')
      .delete()
      .eq('id', id)

    if (deleteError) throw deleteError

    const { error: cleanupError } = await supabase
      .from('ops_quickbooks_sync_jobs')
      .delete()
      .eq('entity_type', 'invoice')
      .eq('entity_id', id)

    if (cleanupError) throw cleanupError

    if (current?.appointment_id) {
      const { error: appointmentUpdateError } = await supabase
        .from('ops_appointments')
        .update({
          updated_at: new Date().toISOString(),
          quickbooks_sync_status: 'held',
        })
        .eq('id', current.appointment_id)

      if (appointmentUpdateError) throw appointmentUpdateError
    }

    return NextResponse.json({
      success: true,
      appointment_id: current?.appointment_id || null,
    })
  } catch (error) {
    console.error('[ops/invoices/:id][DELETE] Error:', error)
    return NextResponse.json(
      { error: 'Failed to delete invoice' },
      { status: 500 },
    )
  }
}
