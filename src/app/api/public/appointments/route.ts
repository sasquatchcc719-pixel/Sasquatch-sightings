/**
 * Public Appointment Booking API
 * Called from sasquatch.com booking widget — no user session required.
 * Secured by BOOKING_API_SECRET header.
 */

import { serviceLineTotal } from '@/lib/ops/service-pricing'
import { after, NextRequest, NextResponse } from 'next/server'
import {
  isNextdoorCode,
  nextdoorServiceSubtotal,
  nextdoorDiscount,
} from '@/lib/nextdoor-promo'
import { createAdminClient } from '@/supabase/server'
import {
  applyAppointmentBuffer,
  calculateAppointmentDurationFromTotal,
  timeToMinutes,
} from '@/lib/ops/availability'
import { getStaffPrioritizedSlots } from '@/lib/ops/staff-availability'
import { sendOpsLifecycleCommunications } from '@/lib/ops/communications'
import { syncAppointmentToQuickBooks } from '@/lib/quickbooks-api'
import { ensureCustomerQuickBooksSyncJob } from '@/lib/ops/quickbooks-sync-jobs'
import { sendAdminSMS } from '@/lib/twilio'
import { sendOneSignalNotification } from '@/lib/onesignal'
import { buildQuickBooksCustomerPayload } from '@/lib/quickbooks'
import { checkServiceArea } from '@/lib/service-area'
import { resolveServiceAddress } from '@/lib/ops/addresses'
import {
  computePromoDiscountAmount,
  computeTieredDiscountAmount,
} from '@/lib/promo-discount'
import { resolveOpsCustomer } from '@/lib/ops/customers'
import { getBookingAlertHistory } from '@/lib/ops/booking-alert-context'
import {
  cancelReactivationForCustomer,
  describeReactivationTouch,
} from '@/lib/ops/reactivation-campaign'
import {
  leadSourceUpdatePayload,
  normalizeLeadSourceForWrite,
} from '@/lib/server/lead-sources'
import { createCustomerPhotoUploadToken } from '@/lib/ops/customer-photo-upload-token'
import { isExcludedFromBooking } from '@/lib/ops/bookable-catalog'
import { MINIMUM_JOB_TOTAL } from '@/lib/ops/booking-pricing'
import { isBlacklisted } from '@/lib/blacklist'
import { recordBookingCouponTextChoice } from '@/lib/ops/record-booking-coupon-text-choice'
import {
  finalizeTomorrowFillBooking,
  releaseTomorrowFillOffer,
  reserveTomorrowFillOffer,
  validateTomorrowFillPromoToken,
} from '@/lib/ops/tomorrow-fill'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-booking-secret',
}

const MINIMUM_SAME_DAY_LEAD_MINUTES = 60

function slotUnavailable(
  message = 'That time is no longer available. Please pick another appointment time.',
) {
  return NextResponse.json(
    { code: 'SLOT_UNAVAILABLE', error: message },
    { status: 409, headers: CORS },
  )
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatLeadSourceForNotification(params: {
  leadSource: string | null | undefined
  leadSourceDetail: string | null | undefined
}): string {
  const source = String(params.leadSource || '').trim()
  const detail = String(params.leadSourceDetail || '').trim()
  if (!source) return 'Not captured'
  return detail ? `${source} - ${detail}` : source
}

function formatBookingMethodForNotification(params: {
  source: string | null | undefined
  bookingChannel: string | null | undefined
}): string {
  if (params.bookingChannel === 'business_card') return 'Business Card'
  const source = String(params.source || '').trim()
  const channel = String(params.bookingChannel || '')
    .trim()
    .replace(/_/g, ' ')
  if (source && channel && source.toLowerCase() !== channel.toLowerCase()) {
    return `${source} (${channel})`
  }
  return source || channel || 'Unknown'
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS })
}

export async function POST(request: NextRequest) {
  let tomorrowFillReservation: { recipient_id: string } | null = null
  let tomorrowFillAppointmentCreated = false
  try {
    // Validate booking secret
    const secret = request.headers.get('x-booking-secret')
    if (!secret || secret !== process.env.BOOKING_API_SECRET) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: CORS },
      )
    }

    const body = await request.json()
    const supabase = createAdminClient()

    // --- Validate required fields ---
    const firstName = String(body.customer?.first_name || '').trim()
    const lastName = String(body.customer?.last_name || '').trim()
    const email = String(body.customer?.email || '').trim()
    const phone = String(body.customer?.phone || '').trim()
    const notes = body.customer?.notes
      ? String(body.customer.notes).trim()
      : null

    if (
      !firstName ||
      !lastName ||
      !email ||
      phone.replace(/\D/g, '').length < 10
    ) {
      return NextResponse.json(
        {
          error:
            'First name, last name, email, and a valid phone number are required',
        },
        { status: 400, headers: CORS },
      )
    }

    if (await isBlacklisted(phone)) {
      return NextResponse.json(
        { error: 'We are unable to accept this booking.' },
        { status: 403, headers: CORS },
      )
    }

    const street1 = String(body.address?.street_1 || '').trim()
    const city = String(body.address?.city || '').trim()
    const state = String(body.address?.state || 'CO').trim()
    const zipCode = String(body.address?.zip_code || '').trim()

    if (!street1 || !city || !zipCode) {
      return NextResponse.json(
        { error: 'Service address is required' },
        { status: 400, headers: CORS },
      )
    }

    // Validate service area
    const serviceAreaCheck = checkServiceArea(zipCode)
    if (!serviceAreaCheck.allowed) {
      return NextResponse.json(
        { error: serviceAreaCheck.message },
        { status: 400, headers: CORS },
      )
    }

    const appointmentDate = String(
      body.appointment?.appointment_date || '',
    ).trim()
    const startTime = String(body.appointment?.start_time || '').trim()
    const leadSource = String(body.appointment?.lead_source || '').trim()
    const leadSourceKey = String(body.appointment?.lead_source_key || '').trim()
    const leadSourceDetail = String(
      body.appointment?.lead_source_detail || '',
    ).trim()

    if (!appointmentDate || !startTime) {
      return NextResponse.json(
        { error: 'Appointment date and time are required' },
        { status: 400, headers: CORS },
      )
    }

    const lineItems: Array<{
      service_catalog_item_id?: string
      name_snapshot: string
      quantity: number
      unit_price: number
      duration_minutes?: number
      pricing_unit?: string
      category?: string
    }> = Array.isArray(body.line_items) ? body.line_items : []

    if (lineItems.length === 0) {
      return NextResponse.json(
        { error: 'At least one service is required' },
        { status: 400, headers: CORS },
      )
    }

    if (
      lineItems.some((item) =>
        isExcludedFromBooking({ name: item.name_snapshot }),
      )
    ) {
      return NextResponse.json(
        { error: 'This service is no longer available for online booking.' },
        { status: 400, headers: CORS },
      )
    }

    // Offer qualification is service-only. Travel, tax and fees never unlock TF35.
    const serviceOnlySubtotal = lineItems
      .filter(
        (item) =>
          !['travel', 'fees', 'tax'].includes(
            String(item.category || '').toLowerCase(),
          ) &&
          !/^(mileage[ /-]*travel|travel fee|tax|fee)$/i.test(
            item.name_snapshot,
          ),
      )
      .reduce((sum, item) => sum + serviceLineTotal(item), 0)
    if (serviceAreaCheck.travelCharge > 0) {
      lineItems.push({
        name_snapshot: 'Mileage/ Travel',
        quantity: 1,
        unit_price: serviceAreaCheck.travelCharge,
        duration_minutes: 0,
        pricing_unit: 'fixed',
        category: 'Travel',
      })
    }

    // Hydrate pricing_unit from the catalog for any items that provided a
    // service_catalog_item_id. This ensures duration is not multiplied by
    // quantity for measurement-based services (per_linear_foot, per_sqft, etc.)
    const nextdoorCatalog = new Map<
      string,
      { name: string; slug: string; category: string }
    >()
    const catalogIds = lineItems
      .map((i) => i.service_catalog_item_id)
      .filter(Boolean) as string[]
    if (catalogIds.length > 0) {
      const { data: catalogRows } = await supabase
        .from('service_catalog_items')
        .select('id, name, slug, pricing_unit, category, base_price')
        .in('id', catalogIds)
      if (catalogRows) {
        for (const row of catalogRows) nextdoorCatalog.set(row.id, row)
        if (catalogRows.some((item) => isExcludedFromBooking(item))) {
          return NextResponse.json(
            {
              error: 'This service is no longer available for online booking.',
            },
            { status: 400, headers: CORS },
          )
        }
        const catalogMap = new Map(
          catalogRows.map((r) => [
            r.id,
            {
              pricing_unit: r.pricing_unit,
              category: r.category,
              base_price: r.base_price,
            },
          ]),
        )
        for (const item of lineItems) {
          if (item.service_catalog_item_id) {
            const catalogItem = catalogMap.get(item.service_catalog_item_id)
            if (
              catalogItem?.base_price != null &&
              Number(catalogItem.base_price) !== Number(item.unit_price)
            ) {
              return NextResponse.json(
                {
                  error:
                    'Pricing has changed. Refresh the page and review the updated quote before booking.',
                },
                { status: 409, headers: CORS },
              )
            }
            if (!item.pricing_unit) {
              item.pricing_unit = catalogItem?.pricing_unit ?? 'fixed'
            }
            if (!item.category) {
              item.category = catalogItem?.category ?? undefined
            }
          }
        }
      }
    }

    // --- Validate & apply promo code ---
    let discountAmount = 0
    let promoCode = body.promo_code
      ? String(body.promo_code).toUpperCase().trim()
      : null
    const tomorrowFillToken = String(body.tomorrow_fill_token || '').trim()
    if (isNextdoorCode(promoCode) && tomorrowFillToken)
      return NextResponse.json(
        { error: 'NEXTDOOR35 cannot combine with another offer.' },
        { status: 400, headers: CORS },
      )
    const tomorrowFillOffer = tomorrowFillToken
      ? await validateTomorrowFillPromoToken(tomorrowFillToken)
      : null

    if (tomorrowFillToken && !tomorrowFillOffer) {
      return NextResponse.json(
        { error: 'This private offer is no longer available.' },
        { status: 409, headers: CORS },
      )
    }
    if (tomorrowFillOffer) promoCode = tomorrowFillOffer.offerCode
    if (promoCode === 'TF35' && !tomorrowFillOffer) {
      return NextResponse.json(
        { error: 'A valid private offer link is required for TF35.' },
        { status: 409, headers: CORS },
      )
    }
    let nextdoorServiceTotal: number | null = null
    if (isNextdoorCode(promoCode)) {
      if (
        body.percentage_discount ||
        body.discount_amount ||
        body.discount_applied ||
        lineItems.some(
          (l) =>
            !Number.isFinite(l.unit_price) ||
            !Number.isFinite(l.quantity) ||
            l.unit_price < 0 ||
            l.quantity <= 0,
        )
      )
        return NextResponse.json(
          {
            error:
              'NEXTDOOR35 cannot combine with another discount or credit. Choose one discount.',
          },
          { status: 400, headers: CORS },
        )
      if (catalogIds.some((id) => !nextdoorCatalog.has(id)))
        return NextResponse.json(
          { error: 'Please refresh the service list before using NEXTDOOR35.' },
          { status: 400, headers: CORS },
        )
      nextdoorServiceTotal = nextdoorServiceSubtotal(
        lineItems.map((l) => {
          const canonical = l.service_catalog_item_id
            ? nextdoorCatalog.get(l.service_catalog_item_id)
            : null
          return canonical
            ? {
                ...l,
                name_snapshot: canonical.name,
                category: canonical.category,
                slug: canonical.slug,
              }
            : l
        }),
      )
      if (!nextdoorDiscount(nextdoorServiceTotal))
        return NextResponse.json(
          {
            error:
              'NEXTDOOR35 requires services totaling $300 or more before discount, travel, fees and tax.',
          },
          { status: 400, headers: CORS },
        )
    }
    let promoCodeId: string | null = null
    let appliedPromoCode: string | null = null

    if (promoCode) {
      const { data: promo } = await supabase
        .from('promo_codes')
        .select(
          'id, discount_type, discount_amount, expires_at, max_uses, use_count',
        )
        .eq('code', promoCode)
        .eq('active', true)
        .maybeSingle()

      if (promo) {
        // Enforce expiry
        if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
          return NextResponse.json(
            { error: `Promo code "${promoCode}" has expired.` },
            { status: 400, headers: CORS },
          )
        }
        // Enforce usage cap
        if (promo.max_uses !== null && promo.use_count >= promo.max_uses) {
          return NextResponse.json(
            { error: `Promo code "${promoCode}" has reached its usage limit.` },
            { status: 400, headers: CORS },
          )
        }

        const subtotal = lineItems.reduce(
          (sum, item) => sum + serviceLineTotal(item),
          0,
        )
        if (isNextdoorCode(promoCode)) {
          discountAmount = nextdoorDiscount(nextdoorServiceTotal!)
        } else if (promo.discount_type === 'tiered') {
          const { data: tiers } = await supabase
            .from('promo_code_tiers')
            .select('min_spend, discount_amount')
            .eq('promo_code_id', promo.id)
          discountAmount = computeTieredDiscountAmount(
            subtotal,
            (tiers || []).map((t) => ({
              min_spend: Number(t.min_spend),
              discount_amount: Number(t.discount_amount),
            })),
          )
        } else {
          discountAmount = computePromoDiscountAmount(
            subtotal,
            promo.discount_type,
            Number(promo.discount_amount),
          )
        }
        promoCodeId = promo.id
        appliedPromoCode = String(promoCode).toUpperCase()
      }
    }

    if (isNextdoorCode(promoCode) && !promoCodeId)
      return NextResponse.json(
        { error: 'NEXTDOOR35 is unavailable.' },
        { status: 400, headers: CORS },
      )

    // --- Partner attribution ---
    // A booking belongs to a partner location when the landing page passed
    // partner_id, or when the promo code IS a partner's coupon (MILA20 etc).
    let partnerId: string | null = null
    let partnerDetail: string | null = null
    const requestedPartnerId = String(body.appointment?.partner_id || '').trim()
    if (/^[0-9a-f-]{36}$/i.test(requestedPartnerId)) {
      const { data: partnerRow } = await supabase
        .from('partners')
        .select('id, location_name, company_name')
        .eq('id', requestedPartnerId)
        .eq('partner_type', 'location')
        .maybeSingle()
      partnerId = partnerRow?.id ?? null
      partnerDetail =
        partnerRow?.location_name ?? partnerRow?.company_name ?? null
    }
    if (!partnerId && appliedPromoCode) {
      const { data: couponPartner } = await supabase
        .from('partners')
        .select('id, location_name, company_name')
        .eq('partner_type', 'location')
        .ilike('coupon_code', appliedPromoCode)
        .maybeSingle()
      partnerId = couponPartner?.id ?? null
      partnerDetail =
        couponPartner?.location_name ?? couponPartner?.company_name ?? null
    }

    let attributedTapId: string | null = null
    const requestedTapId = String(body.appointment?.tap_id || '').trim()
    if (/^[0-9a-f-]{36}$/i.test(requestedTapId)) {
      const { data: tapRow } = await supabase
        .from('nfc_card_taps')
        .select('id, partner_id')
        .eq('id', requestedTapId)
        .maybeSingle()
      if (tapRow && tapRow.partner_id === partnerId) attributedTapId = tapRow.id
    }

    // The public site and personal card page share checkout, but are distinct
    // booking methods. An exact personal tap also recognizes older clients.
    const isBusinessCardBooking =
      !partnerId &&
      ((Boolean(attributedTapId) &&
        (!leadSourceKey ||
          ['nfc_partner', 'business_card'].includes(leadSourceKey))) ||
        (body.appointment?.booking_channel === 'business_card' &&
          leadSourceKey === 'business_card'))

    const normalizedLeadSource = await normalizeLeadSourceForWrite({
      supabase,
      sourceKey: partnerId
        ? 'nfc_partner'
        : isBusinessCardBooking
          ? 'business_card'
          : leadSourceKey,
      legacyValue: partnerId ? null : leadSource,
      detail: partnerId ? partnerDetail : leadSourceDetail,
      requireActive: true,
      requirePublic: true,
    })

    if (!normalizedLeadSource.ok) {
      return NextResponse.json(
        { error: normalizedLeadSource.error },
        { status: 400, headers: CORS },
      )
    }

    // --- Find or create customer ---
    const fullName = `${firstName} ${lastName}`.trim()
    const resolvedCustomer = await resolveOpsCustomer({
      supabase,
      firstName,
      lastName,
      email,
      phone,
      notes,
    })
    const customerId = resolvedCustomer.id
    const quickbooksCustomerId = resolvedCustomer.quickbooks_customer_id
    const bookingAlertHistory = await getBookingAlertHistory({
      supabase,
      customerId,
      phone,
    })

    // --- Find or create service address ---
    const resolved = await resolveServiceAddress(supabase, customerId, {
      label: 'Service Address',
      street_1: street1,
      city,
      state,
      zip_code: zipCode,
    })

    if (!resolved) {
      return NextResponse.json(
        { error: 'Failed to save service address' },
        { status: 500, headers: CORS },
      )
    }

    const addressId = resolved.id

    if (
      tomorrowFillOffer &&
      (body.percentage_discount ||
        lineItems.some((item) => item.unit_price < 0 || item.quantity <= 0))
    )
      return NextResponse.json(
        { error: 'TF35 cannot combine with another discount or credit.' },
        { status: 400, headers: CORS },
      )
    if (tomorrowFillOffer && !promoCodeId)
      return NextResponse.json(
        {
          error:
            'This private offer coupon is unavailable; please contact the office.',
        },
        { status: 409, headers: CORS },
      )
    const requestedPercentageDiscount =
      body.percentage_discount &&
      typeof body.percentage_discount === 'object' &&
      body.percentage_discount.scope === 'rug_cleaning'
        ? {
            label: 'Multi-rug discount',
            percent: 10,
            scope: 'rug_cleaning',
          }
        : null
    const rugLineItems = lineItems.filter(
      (item) => item.category?.toLowerCase() === 'rug cleaning',
    )
    const rugUnitCount = rugLineItems.reduce((sum, item) => {
      const unit = String(item.pricing_unit || '').toLowerCase()
      const isMeasurement =
        unit.includes('sq') ||
        unit.includes('square') ||
        unit.includes('linear')
      return sum + (isMeasurement ? 1 : Number(item.quantity || 0))
    }, 0)
    const rugDiscountEligible = requestedPercentageDiscount && rugUnitCount >= 2
    const percentageDiscountScopeSubtotal = rugLineItems.reduce(
      (sum, item) => sum + serviceLineTotal(item),
      0,
    )
    const percentageDiscountAmount = rugDiscountEligible
      ? Number(
          (
            (percentageDiscountScopeSubtotal *
              requestedPercentageDiscount.percent) /
            100
          ).toFixed(2),
        )
      : 0

    // --- Calculate totals ---
    const subtotal = lineItems.reduce(
      (sum, item) => sum + serviceLineTotal(item),
      0,
    )
    if (tomorrowFillOffer)
      discountAmount = Number(tomorrowFillOffer.offerAmount)
    const total = Math.max(
      0,
      subtotal - discountAmount - percentageDiscountAmount,
    )

    if (subtotal < MINIMUM_JOB_TOTAL) {
      return NextResponse.json(
        {
          error: `Our minimum service subtotal is $${MINIMUM_JOB_TOTAL}. Please add more services before booking.`,
        },
        { status: 400, headers: CORS },
      )
    }

    if (
      tomorrowFillOffer &&
      serviceOnlySubtotal < Number(tomorrowFillOffer.minimumSubtotal)
    ) {
      return NextResponse.json(
        {
          error: `This offer applies to cleanings of $${tomorrowFillOffer.minimumSubtotal} or more.`,
        },
        { status: 400, headers: CORS },
      )
    }

    // --- Calculate end time based on dollar amount ---
    // Simple tier system: $0-300 = 2hr, $301-600 = 3hr, $601+ = 4hr
    const appointmentDuration = calculateAppointmentDurationFromTotal(
      serviceOnlySubtotal,
      lineItems,
    )
    const buffered = applyAppointmentBuffer(appointmentDuration)
    const [sh, sm] = startTime.split(':').map(Number)
    if (!Number.isFinite(sh) || !Number.isFinite(sm)) {
      return NextResponse.json(
        { error: 'Please choose a valid appointment time.' },
        { status: 400, headers: CORS },
      )
    }
    const endTotal = sh * 60 + sm + buffered
    const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}:00`

    const now = new Date()
    const todayMT = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Denver',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
    if (appointmentDate < todayMT) {
      return slotUnavailable('Please choose a future appointment date.')
    }

    const currentTimeMT = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Denver',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now)
    const minStartMinutes =
      appointmentDate === todayMT
        ? timeToMinutes(currentTimeMT) + MINIMUM_SAME_DAY_LEAD_MINUTES
        : undefined

    const requestedStart = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}:00`

    const staffResult = await getStaffPrioritizedSlots({
      supabase,
      date: appointmentDate,
      requiredMinutes: buffered,
      minStartMinutes,
      maxResults: 12,
      requestedStartTime: requestedStart,
    })

    if (!staffResult) return slotUnavailable()

    if (tomorrowFillOffer) {
      tomorrowFillReservation = await reserveTomorrowFillOffer({
        token: tomorrowFillToken,
        phone,
      })
      if (!tomorrowFillReservation) {
        return NextResponse.json(
          { error: 'This limited offer was just claimed by another customer.' },
          { status: 409, headers: CORS },
        )
      }
    }

    const assignedStaffUserId = staffResult.staffUserId
    let technicianSchedule = 'Unassigned'
    if (assignedStaffUserId) {
      const { data: staffUser, error: staffError } = await supabase
        .from('staff_users')
        .select('display_name')
        .eq('id', assignedStaffUserId)
        .maybeSingle()

      if (staffError) {
        console.error('[public/appointments] Staff lookup error:', staffError)
      }
      technicianSchedule = staffUser?.display_name || 'Unassigned'
    }

    // --- Determine appointment status ---
    const appointmentStatus = serviceAreaCheck.requiresApproval
      ? 'pending_approval'
      : 'booked'

    // --- Create appointment ---
    // Public website bookings are always service appointments. Estimate
    // requests from visitors are out of scope; Charles creates estimates
    // manually from the admin UI.
    const { data: appointment, error: appointmentError } = await supabase
      .from('ops_appointments')
      .insert({
        customer_id: customerId,
        service_address_id: addressId,
        appointment_date: appointmentDate,
        start_time: startTime,
        end_time: endTime,
        status: appointmentStatus,
        payment_status: 'unpaid',
        quoted_total: total,
        booking_channel: tomorrowFillReservation
          ? 'tomorrow_fill_sms'
          : isBusinessCardBooking
            ? 'business_card'
            : 'website',
        source: 'website',
        ...(body.appointment?.expects_gift_card === true
          ? { expects_gift_card: true }
          : {}),
        ...leadSourceUpdatePayload(normalizedLeadSource.source),
        kind: 'service',
        assigned_staff_user_id: assignedStaffUserId,
        partner_id: partnerId,
        tomorrow_fill_recipient_id:
          tomorrowFillReservation?.recipient_id || null,
      })
      // reactivation_click_id is filled by a DB trigger on insert.
      .select('id, reactivation_click_id')
      .single()

    if (appointmentError) throw appointmentError
    tomorrowFillAppointmentCreated = true
    if (attributedTapId) {
      const { error: tapAttributionError } = await supabase
        .from('nfc_card_taps')
        .update({
          appointment_id: appointment.id,
          converted: true,
          converted_at: new Date().toISOString(),
          conversion_type: 'booking',
        })
        .eq('id', attributedTapId)
      if (tapAttributionError) {
        console.error(
          '[public/appointments] tap attribution failed:',
          tapAttributionError,
        )
      }
    }
    await cancelReactivationForCustomer(customerId, 'booked_job')

    // --- Create invoice ---
    const { data: invoice, error: invoiceError } = await supabase
      .from('ops_invoices')
      .insert({
        appointment_id: appointment.id,
        subtotal,
        discount_amount: discountAmount,
        percentage_discount_label: rugDiscountEligible
          ? requestedPercentageDiscount.label
          : null,
        percentage_discount_percent: rugDiscountEligible
          ? requestedPercentageDiscount.percent
          : 0,
        percentage_discount_scope: rugDiscountEligible
          ? requestedPercentageDiscount.scope
          : null,
        percentage_discount_amount: percentageDiscountAmount,
        // Which code produced the discount is stored here so per-code ROI
        // (which jobs, how much revenue) is queryable — use_count alone is
        // just a global counter.
        discount_metadata: {
          ...(isNextdoorCode(appliedPromoCode)
            ? {
                public_offer: {
                  code: 'NEXTDOOR35',
                  minimum_service_cents: 30000,
                  service_subtotal: nextdoorServiceTotal,
                  stacking: false,
                },
              }
            : {}),
          ...(tomorrowFillOffer
            ? {
                returning_offer: {
                  recipient_id: tomorrowFillOffer.recipientId,
                  minimum_service_cents: Math.round(
                    tomorrowFillOffer.minimumSubtotal * 100,
                  ),
                  amount: tomorrowFillOffer.offerAmount,
                },
              }
            : {}),
          ...(rugDiscountEligible
            ? {
                multi_rug: {
                  rug_units: rugUnitCount,
                  rug_subtotal: Number(
                    percentageDiscountScopeSubtotal.toFixed(2),
                  ),
                },
              }
            : {}),
          ...(appliedPromoCode
            ? {
                promo: {
                  code: appliedPromoCode,
                  amount: Number(discountAmount.toFixed(2)),
                },
              }
            : {}),
        },
        total,
        status: 'draft',
        sync_status: 'pending',
      })
      .select('id')
      .single()

    if (invoiceError) throw invoiceError

    // --- Insert line items ---
    const invoiceLines = lineItems.map((item, sortOrder) => ({
      sort_order: sortOrder,
      invoice_id: invoice.id,
      description: item.name_snapshot,
      service_catalog_item_id: item.service_catalog_item_id ?? null,
      quantity: item.quantity,
      unit_price: item.unit_price,
      line_total: serviceLineTotal(item),
    }))

    await supabase.from('ops_invoice_line_items').insert(invoiceLines)

    // --- Insert appointment line items ---
    const appointmentLines = lineItems.map((item, sortOrder) => ({
      sort_order: sortOrder,
      appointment_id: appointment.id,
      service_catalog_item_id: item.service_catalog_item_id ?? null,
      name_snapshot: item.name_snapshot,
      quantity: item.quantity,
      unit_price: item.unit_price,
      duration_minutes: item.duration_minutes || 0,
      line_total: serviceLineTotal(item),
    }))

    await supabase.from('ops_appointment_line_items').insert(appointmentLines)

    if (tomorrowFillReservation) {
      await finalizeTomorrowFillBooking({
        recipientId: tomorrowFillReservation.recipient_id,
        appointmentId: appointment.id,
        bookingTotal: total,
        appointmentMinutes: appointmentDuration,
        appointmentDate,
      })
    }

    // --- Status events ---
    const statusNotes = serviceAreaCheck.requiresApproval
      ? 'Appointment created via sasquatch.com booking widget (pending approval for extended service area)'
      : serviceAreaCheck.travelCharge > 0
        ? `Appointment created via sasquatch.com booking widget ($${serviceAreaCheck.travelCharge} travel fee applied)`
        : 'Appointment created via sasquatch.com booking widget'

    await Promise.all([
      supabase.from('ops_appointment_status_events').insert({
        appointment_id: appointment.id,
        from_status: null,
        to_status: appointmentStatus,
        notes: statusNotes,
      }),
      supabase.from('ops_invoice_status_events').insert({
        invoice_id: invoice.id,
        from_status: null,
        to_status: 'draft',
        notes: 'Invoice created via website booking',
      }),
      ensureCustomerQuickBooksSyncJob(
        supabase,
        customerId,
        buildQuickBooksCustomerPayload({
          customerId,
          fullName,
          email,
          phone,
          address: { street_1: street1, city, state, zip_code: zipCode },
        }),
      ),
    ])

    const couponTextChoice = body.customer?.coupon_text_choice
    if (couponTextChoice === 'yes' || couponTextChoice === 'no') {
      await recordBookingCouponTextChoice(
        supabase,
        customerId,
        phone,
        couponTextChoice,
        'website',
      ).catch((error) =>
        console.error('[public/appointments] Coupon text preference:', error),
      )
    }

    // Return the booking receipt before waiting on messaging and accounting services.
    after(async () => {
      // Only send confirmation comms if fully booked (not pending approval)
      if (appointmentStatus === 'booked') {
        const [commsResult, qbResult] = await Promise.allSettled([
          sendOpsLifecycleCommunications({
            event: 'job_scheduled',
            appointmentId: appointment.id,
          }),
          syncAppointmentToQuickBooks(appointment.id),
        ])
        if (commsResult.status === 'rejected')
          console.error(
            '[public/appointments] Comms error:',
            commsResult.reason,
          )
        if (qbResult.status === 'rejected')
          console.error('[public/appointments] QB sync error:', qbResult.reason)
      }

      // --- Notify admin (SMS + push + email) ---
      const serviceNames = lineItems
        .map((item) => item.name_snapshot)
        .filter(Boolean)
        .join(', ')
      const statusLabel =
        appointmentStatus === 'pending_approval' ? ' (NEEDS APPROVAL)' : ''
      const adminHeading = `New job booked${statusLabel}!`
      const notificationLeadSource = formatLeadSourceForNotification({
        leadSource: normalizedLeadSource.source.lead_source,
        leadSourceDetail: normalizedLeadSource.source.lead_source_detail,
      })
      const notificationBookingMethod = formatBookingMethodForNotification({
        source: 'website',
        bookingChannel: tomorrowFillReservation
          ? 'tomorrow_fill_sms'
          : isBusinessCardBooking
            ? 'business_card'
            : 'website',
      })
      const reactivationTouch = await describeReactivationTouch({
        supabase,
        customerId,
        reactivationClickId: appointment.reactivation_click_id ?? null,
      })
      const trackedSmsTouch = tomorrowFillReservation
        ? 'YES: booked from a tracked Tomorrow Fill text link'
        : bookingAlertHistory.recentSmsTouch
      const trackedOutreach = [reactivationTouch, trackedSmsTouch]
        .filter((value): value is string => Boolean(value))
        .join(' · ')
      const trackedOutreachSummary =
        trackedOutreach || 'No tracked reactivation email or promotional text'
      const couponSummary = appliedPromoCode
        ? discountAmount > 0
          ? `${appliedPromoCode} (−$${discountAmount.toFixed(2)})`
          : `${appliedPromoCode} (no discount applied)`
        : 'None'
      const totalDiscountAmount = discountAmount + percentageDiscountAmount
      const adminMsg = [
        adminHeading,
        `${fullName} — $${total.toFixed(2)}`,
        `Lead source: ${notificationLeadSource}`,
        ...(reactivationTouch ? [`Reactivation: ${reactivationTouch}`] : []),
        `Booking method: ${notificationBookingMethod}`,
        `Technician schedule: ${technicianSchedule}`,
        `${serviceNames}`,
        `${street1}, ${city}, ${state} ${zipCode}`,
        `${appointmentDate} at ${startTime.slice(0, 5)}`,
        ...(serviceAreaCheck.travelCharge > 0
          ? [
              `Travel-charge area - $${serviceAreaCheck.travelCharge} travel fee`,
            ]
          : []),
      ].join('\n')

      await Promise.allSettled([
        sendAdminSMS(adminMsg, 'new_booking'),
        sendOneSignalNotification({
          heading: adminHeading,
          content: `${fullName} — $${total.toFixed(2)} · ${appointmentDate}`,
          data: {
            type: 'new_booking',
            appointment_id: appointment.id,
          },
        }),
        (async () => {
          const adminEmail = process.env.ADMIN_EMAIL
          const resendKey = process.env.RESEND_API_KEY
          if (!adminEmail || !resendKey) return
          const { Resend } = await import('resend')
          const resend = new Resend(resendKey)
          const fromEmail =
            process.env.OPS_EMAIL_FROM ||
            'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
          await resend.emails.send({
            from: fromEmail,
            to: adminEmail,
            subject: `New Job Booked${statusLabel} — ${fullName} · $${total.toFixed(2)}${appliedPromoCode ? ` · ${appliedPromoCode}` : ''}${reactivationTouch?.startsWith('YES') ? ' · from reactivation email' : ''}`,
            html: `
<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;">
  <h2 style="color:${appointmentStatus === 'pending_approval' ? '#f59e0b' : '#16a34a'};margin:0 0 16px;">New Job Booked${statusLabel}</h2>
  ${serviceAreaCheck.travelCharge > 0 ? `<p style="color:#f59e0b;font-weight:600;margin:0 0 12px;">Travel-charge area - $${serviceAreaCheck.travelCharge} travel fee applied</p>` : ''}
  <table style="font-size:14px;line-height:1.6;">
    <tr><td style="color:#6b7280;padding-right:12px;">Customer</td><td><strong>${fullName}</strong></td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Customer history</td><td><strong>${escapeHtml(bookingAlertHistory.customerHistory)}</strong></td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Phone</td><td>${phone}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Email</td><td>${email}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Address</td><td>${street1}, ${city}, ${state} ${zipCode}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Date</td><td>${appointmentDate} at ${startTime.slice(0, 5)}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Lead source</td><td>${escapeHtml(notificationLeadSource)}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Booking method</td><td>${escapeHtml(notificationBookingMethod)}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Tracked outreach</td><td><strong>${escapeHtml(trackedOutreachSummary)}</strong></td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Technician schedule</td><td>${escapeHtml(technicianSchedule)}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Services</td><td>${serviceNames}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Subtotal</td><td>$${subtotal.toFixed(2)}</td></tr>
    <tr><td style="color:#6b7280;padding-right:12px;">Coupon</td><td><strong>${escapeHtml(couponSummary)}</strong></td></tr>
    ${percentageDiscountAmount > 0 ? `<tr><td style="color:#6b7280;padding-right:12px;">Other discount</td><td>${escapeHtml(requestedPercentageDiscount?.label || 'Automatic discount')} (${Number(requestedPercentageDiscount?.percent || 0).toFixed(0)}%) — −$${percentageDiscountAmount.toFixed(2)}</td></tr>` : ''}
    ${totalDiscountAmount > 0 ? `<tr><td style="color:#6b7280;padding-right:12px;">Total discounts</td><td>−$${totalDiscountAmount.toFixed(2)}</td></tr>` : ''}
    <tr><td style="color:#6b7280;padding-right:12px;">Total</td><td><strong>$${total.toFixed(2)}</strong></td></tr>
  </table>
  <a href="https://sightings.sasquatchcarpet.com/admin/operations" style="display:inline-block;margin-top:20px;padding:10px 24px;background:#16a34a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">View in Sightings</a>
</div>`,
          })
        })(),
      ])
    })

    // --- Increment promo code redemption counter (fire-and-forget) ---
    if (promoCodeId) {
      void supabase
        .rpc('increment_promo_use_count', { promo_id: promoCodeId })
        .then(({ error: rpcErr }) => {
          if (rpcErr)
            console.error(
              '[public/appointments] promo use_count increment failed:',
              rpcErr,
            )
        })
    }

    // --- Generate confirmation number ---
    const confirmationNumber = `SC-${appointment.id.slice(0, 8).toUpperCase()}`

    return NextResponse.json(
      {
        success: true,
        appointment_id: appointment.id,
        invoice_id: invoice.id,
        confirmation_number: confirmationNumber,
        photo_upload_token: createCustomerPhotoUploadToken({
          appointmentId: appointment.id,
          invoiceId: invoice.id,
        }),
        total,
        discount_applied: discountAmount + percentageDiscountAmount,
        percentage_discount_applied: percentageDiscountAmount,
      },
      { headers: CORS },
    )
  } catch (error) {
    if (tomorrowFillReservation && !tomorrowFillAppointmentCreated) {
      await releaseTomorrowFillOffer(
        tomorrowFillReservation.recipient_id,
      ).catch((releaseError) =>
        console.error(
          '[public/appointments] Failed to release Tomorrow Fill claim:',
          releaseError,
        ),
      )
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === '23514' &&
      'message' in error &&
      typeof error.message === 'string' &&
      /^Appointment overlaps (an active appointment|blocked schedule time)/.test(
        error.message,
      )
    ) {
      return slotUnavailable()
    }
    console.error('[public/appointments] Error:', error)
    return NextResponse.json(
      { error: 'Failed to create appointment. Please call (719) 249-8791.' },
      { status: 500, headers: CORS },
    )
  }
}
