import {
  missedCallSid,
  claimCallFollowUp,
  sendClaimedCallFollowUp,
} from '@/lib/twilio/call-follow-up-guard'
import {
  projectUnscheduledFollowUp,
  saveUnscheduledFollowUp,
  saveUnscheduledFollowUpInput,
} from '@/lib/ops/unscheduled-follow-up'
import { z } from 'zod'
import {
  recordUnscheduledEmail,
  recordUnscheduledEmailInput,
} from '@/lib/ops/unscheduled-email'
import { assertSupportedGapEstimate } from '@/lib/ops/gap-offer'
import {
  FirstMessageOutcomeError,
  sendFirstCustomerMessage,
} from '@/lib/ops/first-customer-message'
import {
  calendarEventsToAppointmentWindows,
  getAvailableSlots,
  timeToMinutes,
} from '@/lib/ops/availability'
import { rescheduleOfferSchema } from '@/lib/ops/pending-reschedule'
import type { MeasurementContext } from '@/lib/outreach/measurements'
import { createHash } from 'node:crypto'
import { executeVehicleDriver, prepareVehicleDriver } from './fleet-drivers'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/supabase/server'
import { normalizePhone } from '@/lib/blacklist'
import { countUnreadInboundMessages } from '@/lib/conversations-unread'
import { sendConversationReply } from '@/lib/ops/conversation-reply'
import {
  createAiStyleBooking,
  type CreateAiStyleBookingInput,
} from '@/lib/ops/create-ai-style-booking'
import {
  deliverPreparedEstimateQuote,
  prepareEstimateQuote,
} from '@/lib/ops/estimate-email-delivery'
import {
  executeAtomicEstimateConversion,
  prepareEstimateConversion,
  type PreparedEstimateConversion,
} from '@/lib/ops/estimate-conversion'
import { normalizeOpsPhone, opsPhoneLookupVariants } from '@/lib/ops/phone'
import { sendOpsLifecycleCommunications } from '@/lib/ops/communications'
import {
  prepareWarrantyReturn,
  saveWarrantyReturn,
  type WarrantyReturnInput,
} from '@/lib/ops/warranty-return'
import {
  deliverPaidReceipt,
  preparePaidReceipt,
  readPaidReceiptDelivery,
} from '@/lib/ops/paid-receipt'
import {
  prepareAppointmentLeadSource,
  saveAppointmentLeadSource,
  type AppointmentLeadSourceInput,
} from '@/lib/ops/appointment-lead-source'
import { commitPlannedBooking } from '@/lib/ops/commit-planned-booking'
import {
  invalidateGeocodeForAddressUpdate,
  queueGeocodeForStoredAddress,
} from '@/lib/ops/forward-geocode'
import {
  getSlotsForStaff,
  getStaffPrioritizedSlots,
} from '@/lib/ops/staff-availability'

const APP_ORIGIN = 'https://sightings.sasquatchcarpet.com'
const PREVIEW_MINUTES = 10

type Db = SupabaseClient

function client(value?: Db): Db {
  return value ?? createAdminClient()
}

function one<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null)
}

function messageId(
  conversationId: string,
  index: number,
  message: Record<string, unknown>,
) {
  if (typeof message.twilio_sid === 'string' && message.twilio_sid) {
    return message.twilio_sid
  }
  return createHash('sha256')
    .update(
      `${conversationId}:${index}:${String(message.timestamp || '')}:${String(message.role || '')}:${String(message.content || '')}`,
    )
    .digest('hex')
    .slice(0, 32)
}

function projectMessage(conversationId: string, index: number, value: unknown) {
  const row =
    value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    id: messageId(conversationId, index, row),
    direction:
      row.role === 'user' ? ('inbound' as const) : ('outbound' as const),
    content: typeof row.content === 'string' ? row.content : '',
    timestamp: typeof row.timestamp === 'string' ? row.timestamp : null,
    sent_by: typeof row.sent_by === 'string' ? row.sent_by : null,
    provider_message_id:
      typeof row.twilio_sid === 'string' ? row.twilio_sid : null,
  }
}

function durationMinutes(start: string | null, end: string | null): number {
  const toMinutes = (value: string | null) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '')
    return match ? Number(match[1]) * 60 + Number(match[2]) : null
  }
  const from = toMinutes(start)
  const to = toMinutes(end)
  return from == null || to == null || to <= from ? 120 : to - from
}

/**
 * The appointment half of the calendar's Unscheduled tray.
 *
 * Queue membership is deliberately factual: the UI includes every appointment
 * with parked_at set. It is not a claim that the customer is unresponsive or
 * eligible for automated outreach.
 */
export async function listUnscheduledAppointments(
  input: { limit: number; offset: number },
  supplied?: Db,
) {
  const supabase = client(supplied)
  const { data, error, count } = await supabase
    .from('ops_appointments')
    .select(
      `id, customer_id, appointment_date, start_time, end_time, status,
       quoted_total, kind, internal_notes, parked_at, created_at, updated_at,
       follow_up:ops_unscheduled_follow_ups (next_follow_up_date, next_follow_up_time, reviewed_at, review_note, updated_at, resolved_at),
       customer:ops_customers!ops_appointments_customer_id_fkey (
         id, full_name, business_name, phone, email, email_opt_out
       ),
       address:ops_service_addresses!ops_appointments_service_address_id_fkey (
         id, label, street_1, street_2, city, state, zip_code
       ),
       tech:staff_users!ops_appointments_assigned_staff_user_id_fkey (
         id, display_name
       ),
       services:ops_appointment_line_items (
         id, name_snapshot, quantity, line_total, duration_minutes
       )`,
      { count: 'exact' },
    )
    .not('parked_at', 'is', null)
    .order('parked_at', { ascending: true })
    .order('id', { ascending: true })
    .range(input.offset, input.offset + input.limit - 1)
  if (error) throw error

  const appointments = data || []
  const customerIds = Array.from(
    new Set(appointments.map((row) => row.customer_id).filter(Boolean)),
  ) as string[]
  const customers = appointments
    .map((row) => one(row.customer))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
  const normalizedPhones = Array.from(
    new Set(
      customers
        .map((row) => normalizePhone(String(row.phone || '')))
        .filter((phone) => phone.length === 10),
    ),
  )
  const conversationPhones = normalizedPhones.flatMap((phone) => [
    phone,
    `1${phone}`,
    `+1${phone}`,
  ])

  const [{ data: linkedConversations, error: linkedError }, phoneResult] =
    await Promise.all([
      customerIds.length
        ? supabase
            .from('conversations')
            .select(
              'id, phone_number, source, ops_customer_id, messages, status, created_at, updated_at',
            )
            .in('ops_customer_id', customerIds)
            .order('updated_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      conversationPhones.length
        ? supabase
            .from('conversations')
            .select(
              'id, phone_number, source, ops_customer_id, messages, status, created_at, updated_at',
            )
            .in('phone_number', conversationPhones)
            .order('updated_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
    ])
  if (linkedError) throw linkedError
  if (phoneResult.error) throw phoneResult.error

  const conversations = Array.from(
    new Map(
      [...(linkedConversations || []), ...(phoneResult.data || [])].map(
        (row) => [row.id, row],
      ),
    ).values(),
  ).sort((left, right) =>
    String(right.updated_at).localeCompare(String(left.updated_at)),
  )

  const { data: blacklistRows, error: blacklistError } = normalizedPhones.length
    ? await supabase.from('blacklist').select('phone, reason')
    : { data: [], error: null }
  if (blacklistError) throw blacklistError
  const blacklistByPhone = new Map(
    (blacklistRows || []).map((row) => [normalizePhone(row.phone), row]),
  )

  return {
    data: appointments.map((appointment) => {
      const customer = one(appointment.customer)
      const address = one(appointment.address)
      const tech = one(appointment.tech)
      const phone = normalizePhone(String(customer?.phone || ''))
      const linkedConversation = conversations.find(
        (row) => row.ops_customer_id === appointment.customer_id,
      )
      const unlinkedPhoneConversation = conversations.find(
        (row) =>
          !row.ops_customer_id &&
          phone.length === 10 &&
          normalizePhone(String(row.phone_number || '')) === phone,
      )
      const conversation = linkedConversation || unlinkedPhoneConversation
      const conversationMatchBasis = linkedConversation
        ? ('customer_id' as const)
        : unlinkedPhoneConversation
          ? ('unlinked_phone' as const)
          : null
      const messages = Array.isArray(conversation?.messages)
        ? conversation.messages
        : []
      const projectedMessages = messages.map((message, index) =>
        projectMessage(conversation?.id || 'unlinked', index, message),
      )
      const latestMessage = projectedMessages.at(-1) || null
      const latestInbound =
        projectedMessages.findLast(
          (message) => message.direction === 'inbound',
        ) || null
      const parkedAt = String(appointment.parked_at)
      const parkedAtMs = Date.parse(parkedAt)
      const inboundAfterParking = projectedMessages.filter((message) => {
        if (message.direction !== 'inbound' || message.timestamp === null) {
          return false
        }
        const messageAtMs = Date.parse(message.timestamp)
        return (
          Number.isFinite(parkedAtMs) &&
          Number.isFinite(messageAtMs) &&
          messageAtMs > parkedAtMs
        )
      })
      const latestInboundAfterParking = inboundAfterParking.at(-1) || null
      const blacklist = phone.length === 10 ? blacklistByPhone.get(phone) : null

      return {
        id: appointment.id,
        queue_reason: 'parked_for_rescheduling' as const,
        parked_at: parkedAt,
        follow_up: projectUnscheduledFollowUp(appointment.follow_up),
        status: appointment.status,
        kind: appointment.kind,
        last_scheduled_time_window: {
          date: appointment.appointment_date,
          start_time: appointment.start_time,
          end_time: appointment.end_time,
          timezone: 'America/Denver' as const,
        },
        duration_minutes: durationMinutes(
          appointment.start_time,
          appointment.end_time,
        ),
        price: appointment.quoted_total,
        notes: appointment.internal_notes,
        customer: customer
          ? {
              id: customer.id,
              name: customer.business_name || customer.full_name || null,
              phone: customer.phone || null,
              email: customer.email || null,
            }
          : null,
        address: address
          ? {
              id: address.id,
              label: address.label || null,
              street_1: address.street_1 || null,
              street_2: address.street_2 || null,
              city: address.city || null,
              state: address.state || null,
              zip_code: address.zip_code || null,
            }
          : null,
        tech: tech
          ? { id: tech.id, name: tech.display_name || 'Unknown technician' }
          : null,
        services: (appointment.services || []).map((service) => ({
          id: service.id,
          name: service.name_snapshot || null,
          quantity: service.quantity,
          amount: service.line_total,
          duration_minutes: service.duration_minutes,
        })),
        contact_controls: {
          sms: {
            status: blacklist
              ? ('blocked_by_sightings' as const)
              : phone.length === 10
                ? ('not_blocked_by_sightings' as const)
                : ('unknown' as const),
            source: 'Sightings blacklist' as const,
            reason: blacklist?.reason || null,
          },
          email_opt_out: Boolean(customer?.email_opt_out),
        },
        conversation: conversation
          ? {
              id: conversation.id,
              match_basis: conversationMatchBasis,
              status: conversation.status,
              source: conversation.source,
              latest_message: latestMessage,
              latest_inbound_message: latestInbound,
              latest_inbound_after_parking: latestInboundAfterParking,
              inbound_after_parking:
                latestInboundAfterParking === null
                  ? ('no' as const)
                  : ('yes' as const),
              updated_at: conversation.updated_at,
              app_url: `${APP_ORIGIN}/admin/conversations`,
            }
          : null,
        follow_up_assessment: {
          automatic_outreach_eligibility: 'not_determined' as const,
          needs_conversation_review: true,
          explanation:
            'Queue membership and missing post-parking messages do not prove unresponsiveness or permission to contact. Review the stored conversation and contact controls.',
        },
        created_at: appointment.created_at,
        updated_at: appointment.updated_at,
        app_url: `${APP_ORIGIN}/admin/operations/schedule`,
      }
    }),
    pagination: {
      limit: input.limit,
      offset: input.offset,
      total: count ?? appointments.length,
    },
    semantics: {
      source: 'Sightings calendar Unscheduled appointment cards',
      criterion: 'ops_appointments.parked_at IS NOT NULL',
      order: 'parked_at ascending, then appointment id ascending',
      restoration_monitor_visits_included: false,
      note: 'This is only the parked-appointment half of the UI tray. Restoration monitor visits use a separate queue.',
      contact_controls_note:
        'not_blocked_by_sightings means only that the normalized phone does not match the Sightings blacklist. Provider or carrier opt-out state is not verified by this tool.',
    },
    follow_up_tracking: {
      available: true,
      reason:
        'Saved internal follow-up dates use America/Denver. Review due records and current conversations; use set_unscheduled_follow_up to record a review and the next date. Dates do not authorize customer contact.',
    },
  }
}

export async function listConversations(
  input: {
    status?: 'active' | 'completed' | 'escalated'
    source?: string
    customer_id?: string
    phone?: string
    since?: string
    limit: number
    offset: number
  },
  supplied?: Db,
) {
  const supabase = client(supplied)
  let query = supabase
    .from('conversations')
    .select(
      'id, phone_number, source, lead_id, ops_customer_id, messages, ai_enabled, admin_read_at, status, created_at, updated_at',
      { count: 'exact' },
    )
    .order('updated_at', { ascending: false })
    .range(input.offset, input.offset + input.limit - 1)
  if (input.status) query = query.eq('status', input.status)
  if (input.source) query = query.ilike('source', input.source)
  if (input.customer_id) query = query.eq('ops_customer_id', input.customer_id)
  if (input.phone) query = query.eq('phone_number', input.phone)
  if (input.since) query = query.gte('updated_at', input.since)

  const { data, error, count } = await query
  if (error) throw error
  const rows = data || []
  const customerIds = Array.from(
    new Set(rows.map((row) => row.ops_customer_id).filter(Boolean)),
  ) as string[]
  const { data: customers, error: customerError } = customerIds.length
    ? await supabase
        .from('ops_customers')
        .select('id, full_name, business_name, phone, email')
        .in('id', customerIds)
    : { data: [], error: null }
  if (customerError) throw customerError
  const customerById = new Map((customers || []).map((row) => [row.id, row]))

  return {
    data: rows.map((row) => {
      const messages = Array.isArray(row.messages) ? row.messages : []
      const last = messages.length
        ? projectMessage(
            row.id,
            messages.length - 1,
            messages[messages.length - 1],
          )
        : null
      const customer = row.ops_customer_id
        ? customerById.get(row.ops_customer_id) || null
        : null
      return {
        id: row.id,
        phone_number: row.phone_number,
        source: row.source,
        status: row.status,
        ai_enabled: Boolean(row.ai_enabled),
        customer: customer
          ? {
              id: customer.id,
              name: customer.business_name || customer.full_name || null,
              phone: customer.phone || null,
              email: customer.email || null,
            }
          : null,
        unread_count: countUnreadInboundMessages({
          messages: messages as Array<{ role: string; timestamp?: string }>,
          admin_read_at: row.admin_read_at,
        }),
        last_message: last,
        created_at: row.created_at,
        updated_at: row.updated_at,
        app_url: `${APP_ORIGIN}/admin/conversations`,
      }
    }),
    pagination: {
      limit: input.limit,
      offset: input.offset,
      total: count ?? rows.length,
    },
  }
}

export async function getConversation(
  input: {
    id: string
    message_limit: number
    message_offset: number
    include_media: boolean
  },
  supplied?: Db,
) {
  const supabase = client(supplied)
  const { data: conversation, error } = await supabase
    .from('conversations')
    .select(
      'id, phone_number, source, lead_id, ops_customer_id, messages, ai_enabled, admin_read_at, status, created_at, updated_at',
    )
    .eq('id', input.id)
    .maybeSingle()
  if (error) throw error
  if (!conversation) throw new Error('Conversation not found')

  const allMessages = Array.isArray(conversation.messages)
    ? conversation.messages
    : []
  const selected = allMessages.slice(
    input.message_offset,
    input.message_offset + input.message_limit,
  )
  const messages = selected.map((row, localIndex) =>
    projectMessage(conversation.id, input.message_offset + localIndex, row),
  )

  const { data: customer, error: customerError } = conversation.ops_customer_id
    ? await supabase
        .from('ops_customers')
        .select('id, full_name, business_name, phone, email, notes')
        .eq('id', conversation.ops_customer_id)
        .maybeSingle()
    : { data: null, error: null }
  if (customerError) throw customerError

  const { data: draft, error: draftError } = await supabase
    .from('mcp_saved_conversation_drafts')
    .select('id, body, status, created_at, updated_at')
    .eq('conversation_id', input.id)
    .eq('status', 'draft')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (draftError && draftError.code !== '42P01') throw draftError

  let media: Array<Record<string, unknown>> = []
  if (input.include_media) {
    const providerIds = new Set(
      messages
        .map((message) => message.provider_message_id)
        .filter((id): id is string => Boolean(id)),
    )
    const { data: mediaRows, error: mediaError } = await supabase
      .from('ops_customer_media')
      .select(
        'id, twilio_message_sid, content_type, byte_size, status, category, error_message, storage_path, created_at',
      )
      .eq('conversation_id', input.id)
      .order('created_at', { ascending: true })
    if (mediaError) throw mediaError
    media = await Promise.all(
      (mediaRows || [])
        .filter(
          (row) =>
            providerIds.size === 0 || providerIds.has(row.twilio_message_sid),
        )
        .map(async (row) => {
          let url: string | null = null
          let expiresAt: string | null = null
          if (row.status === 'available' && row.storage_path) {
            const seconds = 15 * 60
            const signed = await supabase.storage
              .from('customer-media')
              .createSignedUrl(row.storage_path, seconds)
            url = signed.data?.signedUrl || null
            expiresAt = url
              ? new Date(Date.now() + seconds * 1000).toISOString()
              : null
          }
          return {
            id: row.id,
            provider_message_id: row.twilio_message_sid,
            content_type: row.content_type,
            byte_size: row.byte_size == null ? null : Number(row.byte_size),
            status: row.status,
            category: row.category,
            error: row.error_message,
            url,
            url_expires_at: expiresAt,
            created_at: row.created_at,
          }
        }),
    )
  }

  return {
    data: {
      id: conversation.id,
      phone_number: conversation.phone_number,
      source: conversation.source,
      status: conversation.status,
      ai_enabled: Boolean(conversation.ai_enabled),
      customer: customer
        ? {
            id: customer.id,
            name: customer.business_name || customer.full_name || null,
            phone: customer.phone,
            email: customer.email,
            notes: customer.notes,
          }
        : null,
      unread_count: countUnreadInboundMessages({
        messages: allMessages as Array<{ role: string; timestamp?: string }>,
        admin_read_at: conversation.admin_read_at,
      }),
      messages,
      message_pagination: {
        limit: input.message_limit,
        offset: input.message_offset,
        total: allMessages.length,
      },
      media,
      saved_draft: draft || null,
      created_at: conversation.created_at,
      updated_at: conversation.updated_at,
      app_url: `${APP_ORIGIN}/admin/conversations`,
    },
  }
}

const INVOICE_SELECT = `
  id, invoice_number, appointment_id, status, payment_status, subtotal,
  discount_amount, percentage_discount_amount, tax_amount,
  minimum_charge_adjustment, total, created_at, updated_at,
  ops_appointments (
    id, appointment_date, start_time, end_time, status, quoted_total,
    internal_notes,
    assigned_staff:staff_users!ops_appointments_assigned_staff_user_id_fkey (
      id, display_name
    ),
    ops_customers!ops_appointments_customer_id_fkey (
      id, full_name, first_name, last_name, business_name, email, phone
    ),
    ops_service_addresses (
      id, label, street_1, street_2, city, state, zip_code, gate_code, notes
    )
  ),
  ops_invoice_line_items (
    id, appointment_line_item_id, service_catalog_item_id, description,
    quantity, unit_price, line_total, excluded_at, excluded_reason
  )
`

export async function getInvoice(id: string, supplied?: Db) {
  const supabase = client(supplied)
  const { data: invoice, error } = await supabase
    .from('ops_invoices')
    .select(INVOICE_SELECT)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!invoice) throw new Error('Invoice not found')
  const appointment = one(invoice.ops_appointments)
  const customer = appointment ? one(appointment.ops_customers) : null
  const address = appointment ? one(appointment.ops_service_addresses) : null
  const staff = appointment ? one(appointment.assigned_staff) : null
  return {
    data: {
      id: invoice.id,
      invoice_number: invoice.invoice_number,
      appointment: appointment
        ? {
            id: appointment.id,
            date: appointment.appointment_date,
            start_time: appointment.start_time,
            end_time: appointment.end_time,
            status: appointment.status,
            quoted_total:
              appointment.quoted_total == null
                ? null
                : Number(appointment.quoted_total),
            internal_notes: appointment.internal_notes,
            technician: staff
              ? { id: staff.id, name: staff.display_name }
              : null,
          }
        : null,
      customer: customer
        ? {
            id: customer.id,
            name: customer.business_name || customer.full_name || null,
            first_name: customer.first_name,
            last_name: customer.last_name,
            business_name: customer.business_name,
            email: customer.email,
            phone: customer.phone,
          }
        : null,
      address: address || null,
      line_items: (invoice.ops_invoice_line_items || []).map((line) => ({
        id: line.id,
        appointment_line_item_id: line.appointment_line_item_id,
        service_id: line.service_catalog_item_id,
        description: line.description,
        quantity: Number(line.quantity),
        unit_price: Number(line.unit_price),
        line_total: Number(line.line_total),
        excluded: Boolean(line.excluded_at),
        excluded_reason: line.excluded_reason,
      })),
      subtotal: Number(invoice.subtotal || 0),
      discounts:
        Number(invoice.discount_amount || 0) +
        Number(invoice.percentage_discount_amount || 0),
      tax: Number(invoice.tax_amount || 0),
      minimum_charge_adjustment: Number(invoice.minimum_charge_adjustment || 0),
      total: Number(invoice.total || 0),
      status: invoice.status,
      payment_status: invoice.payment_status,
      created_at: invoice.created_at,
      updated_at: invoice.updated_at,
      app_url: `${APP_ORIGIN}/admin/operations/invoices/${invoice.id}`,
    },
  }
}

export type McpActor = {
  subject: string
  label: string
  scopes: string[]
}

function requireScope(actor: McpActor, scope: string) {
  if (!actor.scopes.includes(scope)) {
    throw new Error(`This OAuth grant does not include ${scope}`)
  }
}

export async function recordUnscheduledEmailEvidence(
  input: z.infer<typeof recordUnscheduledEmailInput>,
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  return recordUnscheduledEmail(
    client(supplied),
    input,
    actor.subject,
    `Connected assistant · ${actor.label}`,
  )
}

export async function setUnscheduledFollowUp(
  input: z.infer<typeof saveUnscheduledFollowUpInput>,
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  if (!input.review_note?.trim()) throw new Error('A review note is required')
  const data = await saveUnscheduledFollowUp(
    client(supplied),
    input,
    actor.subject,
    `Connected assistant · ${actor.label}`,
  )
  return {
    data,
    effect:
      'Internal follow-up saved. No customer message or appointment change.',
  }
}

export async function saveConversationDraft(
  input: { conversation_id: string; body: string },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'communications:draft')
  const supabase = client(supplied)
  const { data: conversation, error: conversationError } = await supabase
    .from('conversations')
    .select('id')
    .eq('id', input.conversation_id)
    .maybeSingle()
  if (conversationError) throw conversationError
  if (!conversation) throw new Error('Conversation not found')

  const now = new Date().toISOString()
  const { data: existing, error: existingError } = await supabase
    .from('mcp_saved_conversation_drafts')
    .select('id')
    .eq('conversation_id', input.conversation_id)
    .eq('created_by', actor.subject)
    .eq('status', 'draft')
    .maybeSingle()
  if (existingError) throw existingError

  const write = existing
    ? supabase
        .from('mcp_saved_conversation_drafts')
        .update({ body: input.body.trim(), updated_at: now })
        .eq('id', existing.id)
        .select('id, conversation_id, body, status, created_at, updated_at')
        .single()
    : supabase
        .from('mcp_saved_conversation_drafts')
        .insert({
          conversation_id: input.conversation_id,
          body: input.body.trim(),
          created_by: actor.subject,
        })
        .select('id, conversation_id, body, status, created_at, updated_at')
        .single()
  const { data, error } = await write
  if (error) throw error
  return { data, effect: 'Draft saved in Sightings. No message was sent.' }
}

type ActionType =
  | 'fleet.driver'
  | 'customer.update'
  | 'conversation.send'
  | 'appointment.create'
  | 'appointment.update'
  | 'appointment.warranty_return'
  | 'appointment.lead_source'
  | 'invoice.paid_receipt'
  | 'estimate.save'
  | 'estimate.decision'
  | 'estimate.send'
  | 'estimate.convert'

function canonicalJson(value: unknown): string {
  const serialized = JSON.stringify(value)
  if (serialized === undefined) {
    throw new TypeError('Confirmation payload must be JSON-serializable')
  }

  const normalized = JSON.parse(serialized) as unknown
  const serialize = (current: unknown): string => {
    if (Array.isArray(current)) {
      return `[${current.map(serialize).join(',')}]`
    }
    if (current !== null && typeof current === 'object') {
      const record = current as Record<string, unknown>
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${serialize(record[key])}`)
        .join(',')}}`
    }
    return JSON.stringify(current)
  }

  return serialize(normalized)
}

export function payloadHash(value: unknown) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

async function storePreview(params: {
  actor: McpActor
  actionType: ActionType
  requiredScope: string
  idempotencyKey: string
  payload: Record<string, unknown>
  preview: Record<string, unknown>
  supabase: Db
}) {
  requireScope(params.actor, params.requiredScope)
  const hash = payloadHash(params.payload)
  await params.supabase
    .from('mcp_action_previews')
    .update({ status: 'expired', action_payload: {}, preview: {} })
    .eq('actor_user_id', params.actor.subject)
    .eq('status', 'pending')
    .lt('expires_at', new Date().toISOString())
  const { data: existing, error: existingError } = await params.supabase
    .from('mcp_action_previews')
    .select('id, payload_hash, preview, status, expires_at')
    .eq('actor_user_id', params.actor.subject)
    .eq('action_type', params.actionType)
    .eq('idempotency_key', params.idempotencyKey)
    .maybeSingle()
  if (existingError) throw existingError
  if (existing) {
    if (existing.payload_hash !== hash) {
      throw new Error('Idempotency key was already used for a different action')
    }
    return {
      confirmation_id: existing.id,
      status: existing.status,
      expires_at: existing.expires_at,
      preview: existing.preview,
    }
  }

  const expiresAt = new Date(
    Date.now() + PREVIEW_MINUTES * 60_000,
  ).toISOString()
  const { data, error } = await params.supabase
    .from('mcp_action_previews')
    .insert({
      actor_user_id: params.actor.subject,
      action_type: params.actionType,
      action_payload: params.payload,
      payload_hash: hash,
      preview: params.preview,
      required_scope: params.requiredScope,
      idempotency_key: params.idempotencyKey,
      expires_at: expiresAt,
    })
    .select('id, preview, status, expires_at')
    .single()
  if (error) throw error
  return {
    confirmation_id: data.id,
    status: data.status,
    expires_at: data.expires_at,
    preview: data.preview,
  }
}

export async function previewVehicleDriver(
  input: {
    date?: string
    vehicle_id: string
    technician_id: string | null
    base_vehicle_id?: string
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  const supabase = client(supplied)
  const prepared = await prepareVehicleDriver(supabase, actor.subject, input)
  return storePreview({
    actor,
    actionType: 'fleet.driver',
    requiredScope: 'business:write',
    idempotencyKey: input.idempotency_key,
    ...prepared,
    supabase,
  })
}

export async function previewCustomerUpdate(
  input: {
    customer_id: string
    customer?: Record<string, unknown>
    address?: Record<string, unknown>
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  const supabase = client(supplied)
  const { data: customer, error } = await supabase
    .from('ops_customers')
    .select(
      'id, first_name, last_name, full_name, business_name, email, phone, notes, email_opt_out, updated_at',
    )
    .eq('id', input.customer_id)
    .maybeSingle()
  if (error) throw error
  if (!customer) throw new Error('Customer not found')

  let address = null
  if (input.address?.id) {
    const result = await supabase
      .from('ops_service_addresses')
      .select(
        'id, customer_id, label, street_1, street_2, city, state, zip_code, gate_code, notes, updated_at',
      )
      .eq('id', String(input.address.id))
      .eq('customer_id', input.customer_id)
      .maybeSingle()
    if (result.error) throw result.error
    if (!result.data) throw new Error('Service address not found for customer')
    address = result.data
  }

  const payload = {
    customer_id: input.customer_id,
    customer: input.customer || null,
    address: input.address || null,
    expected_customer_updated_at: customer.updated_at,
    expected_address_updated_at: address?.updated_at || null,
  }
  return storePreview({
    actor,
    actionType: 'customer.update',
    requiredScope: 'customers:write',
    idempotencyKey: input.idempotency_key,
    payload,
    preview: {
      action: 'Update customer or service address',
      customer_id: input.customer_id,
      before: { customer, address },
      requested_changes: {
        customer: input.customer || null,
        address: input.address || null,
      },
      effects: [
        'Updates the Sightings customer record.',
        ...(input.address
          ? [
              'Updates the selected service address and requeues geocoding if its location changes.',
            ]
          : []),
        'Does not contact the customer.',
      ],
    },
    supabase,
  })
}

export async function previewConversationSend(
  input: {
    conversation_id?: string
    customer_id?: string
    lead_id?: string
    lead_intake?: { phone: string; name?: string }
    body: string
    media_ids: string[]
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  const supabase = client(supplied)
  requireScope(actor, 'customer:contact')
  const callSid = missedCallSid(input.idempotency_key)
  if (callSid && (input.customer_id || input.lead_id || input.lead_intake))
    throw new Error(
      'Missed-call follow-up requires its call-context conversation',
    )
  if (callSid && input.media_ids.length)
    throw new Error('Missed-call follow-up supports text only')
  if (
    [
      input.customer_id,
      input.lead_id,
      input.lead_intake,
      input.conversation_id,
    ].filter(Boolean).length !== 1
  )
    throw new Error(
      'Choose exactly one conversation, verified customer, verified lead, or owner-authorized lead intake',
    )
  if (input.customer_id) {
    if (input.media_ids.length)
      throw new Error('First contact supports text only')
    const customer = await supabase
      .from('ops_customers')
      .select('id,full_name,phone,updated_at,is_internal')
      .eq('id', input.customer_id)
      .single()
    if (customer.error) throw customer.error
    const phone = normalizeOpsPhone(customer.data.phone)
    if (!/^\+1\d{10}$/.test(phone) || customer.data.is_internal)
      throw new Error('Customer has no eligible verified phone')
    const existing = await supabase
      .from('conversations')
      .select('id')
      .or(`ops_customer_id.eq.${input.customer_id},phone_number.eq.${phone}`)
      .limit(1)
      .maybeSingle()
    if (existing.error) throw existing.error
    if (existing.data)
      throw new Error(
        `Existing conversation ${existing.data.id}; inspect it and use conversation_id`,
      )
    return storePreview({
      actor,
      actionType: 'conversation.send',
      requiredScope: 'customer:contact',
      idempotencyKey: input.idempotency_key,
      payload: {
        first_contact: {
          customer_id: customer.data.id,
          phone,
          customer_updated_at: customer.data.updated_at,
        },
        body: input.body.trim(),
        media_ids: [],
      },
      preview: {
        action: 'Send first customer SMS',
        customer_id: customer.data.id,
        customer_name: customer.data.full_name,
        to: phone,
        body: input.body.trim(),
        effects: [
          'Sends this exact text once after a durable owner-authorized claim.',
          'Creates truthful conversation history only after provider acceptance.',
          'Uncertain outcomes never retry automatically; no booking or promotion changes.',
        ],
      },
      supabase,
    })
  }
  if (input.lead_id) {
    if (input.media_ids.length)
      throw new Error('First contact supports text only')
    const lead = await supabase
      .from('leads')
      .select('id,name,phone,source,status,created_at')
      .eq('id', input.lead_id)
      .single()
    if (lead.error) throw lead.error
    const phone = normalizeOpsPhone(lead.data.phone)
    if (!/^\+1\d{10}$/.test(phone))
      throw new Error('Lead has no eligible verified phone')
    if (!['new', 'contacted', 'quoted'].includes(lead.data.status))
      throw new Error('Lead is not eligible for first contact')
    const savedCustomer = await supabase
      .from('ops_customers')
      .select('id')
      .in('phone', opsPhoneLookupVariants(phone))
      .limit(1)
      .maybeSingle()
    if (savedCustomer.error) throw savedCustomer.error
    if (savedCustomer.data)
      throw new Error(
        `Saved customer ${savedCustomer.data.id} already uses this phone; use customer_id or conversation_id`,
      )
    const existing = await supabase
      .from('conversations')
      .select('id')
      .or(`lead_id.eq.${input.lead_id},phone_number.eq.${phone}`)
      .limit(1)
      .maybeSingle()
    if (existing.error) throw existing.error
    if (existing.data)
      throw new Error(
        `Existing conversation ${existing.data.id}; inspect it and use conversation_id`,
      )
    return storePreview({
      actor,
      actionType: 'conversation.send',
      requiredScope: 'customer:contact',
      idempotencyKey: input.idempotency_key,
      payload: {
        first_contact: {
          lead_id: lead.data.id,
          phone,
          lead_created_at: lead.data.created_at,
          lead_source: lead.data.source,
          lead_status: lead.data.status,
        },
        body: input.body.trim(),
        media_ids: [],
      },
      preview: {
        action: 'Send first lead SMS',
        lead_id: lead.data.id,
        lead_name: lead.data.name,
        lead_source: lead.data.source,
        to: phone,
        body: input.body.trim(),
        effects: [
          'Sends this exact text once after a durable owner-authorized claim.',
          'Creates and links truthful conversation history only after provider acceptance.',
          'Uncertain outcomes never retry automatically; no booking or promotion changes.',
        ],
      },
      supabase,
    })
  }
  if (input.lead_intake) {
    if (input.media_ids.length)
      throw new Error('First contact supports text only')
    const phone = normalizeOpsPhone(input.lead_intake.phone)
    if (!/^\+1\d{10}$/.test(phone))
      throw new Error('Lead intake requires an eligible US phone')
    const phoneVariants = opsPhoneLookupVariants(phone)
    const savedCustomer = await supabase
      .from('ops_customers')
      .select('id')
      .in('phone', phoneVariants)
      .limit(1)
      .maybeSingle()
    if (savedCustomer.error) throw savedCustomer.error
    if (savedCustomer.data)
      throw new Error(
        `Saved customer ${savedCustomer.data.id} already uses this phone; use customer_id or conversation_id`,
      )
    const existingConversation = await supabase
      .from('conversations')
      .select('id')
      .in('phone_number', phoneVariants)
      .limit(1)
      .maybeSingle()
    if (existingConversation.error) throw existingConversation.error
    if (existingConversation.data)
      throw new Error(
        `Existing conversation ${existingConversation.data.id}; inspect it and use conversation_id`,
      )
    const leadMatches = await supabase
      .from('leads')
      .select('id,name,phone,source,status,created_at')
      .in('phone', phoneVariants)
      .order('created_at', { ascending: false })
      .limit(2)
    if (leadMatches.error) throw leadMatches.error
    if ((leadMatches.data || []).length > 1)
      throw new Error(
        'Multiple leads use this phone; resolve the identity before contacting',
      )
    const matchedLead = (leadMatches.data || [])[0]
    if (matchedLead) {
      if (!['new', 'contacted', 'quoted'].includes(matchedLead.status))
        throw new Error('Matching lead is not eligible for first contact')
      return previewConversationSend(
        {
          lead_id: matchedLead.id,
          body: input.body,
          media_ids: [],
          idempotency_key: input.idempotency_key,
        },
        actor,
        supabase,
      )
    }
    return storePreview({
      actor,
      actionType: 'conversation.send',
      requiredScope: 'customer:contact',
      idempotencyKey: input.idempotency_key,
      payload: {
        first_contact: {
          new_lead: {
            phone,
            name: input.lead_intake.name?.trim() || null,
            source: 'owner_handoff',
          },
          phone,
        },
        body: input.body.trim(),
        media_ids: [],
      },
      preview: {
        action: 'Create lead and send first SMS',
        lead_intake: {
          name: input.lead_intake.name?.trim() || null,
          source: 'owner_handoff',
        },
        to: phone,
        body: input.body.trim(),
        effects: [
          'On confirmed execution, creates or resolves one exact-phone lead and records the owner handoff.',
          'Sends this exact text once only after the durable lead/phone claim succeeds.',
          'Creates and links truthful conversation history only after provider acceptance.',
          'Uncertain outcomes never retry automatically; no booking or promotion changes.',
        ],
      },
      supabase,
    })
  }
  const { data: conversation, error } = await supabase
    .from('conversations')
    .select('id, phone_number, ops_customer_id, updated_at')
    .eq('id', input.conversation_id)
    .maybeSingle()
  if (error) throw error
  if (!conversation) throw new Error('Conversation not found')
  let followUpEvidence: Record<string, unknown> | null = null
  if (callSid) {
    if (
      !(await claimCallFollowUp(supabase, {
        phone: normalizeOpsPhone(conversation.phone_number),
        callSid,
        conversationId: conversation.id,
        previewOnly: true,
      }))
    )
      throw new Error(
        'Missed-call follow-up is not eligible or already handled',
      )
    const { data: notice, error: noticeError } = await supabase
      .from('missed_call_email_notifications')
      .select(
        'call_sid,conversation_id,occurred_at,finalized_at,sender,recipient,subject,status,provider_id,accepted_at',
      )
      .eq('call_sid', callSid)
      .eq('conversation_id', conversation.id)
      .eq('status', 'accepted')
      .maybeSingle()
    if (noticeError) throw noticeError
    followUpEvidence = notice
      ? {
          source: 'authenticated_owner_email_bridge',
          call_sid: notice.call_sid,
          conversation_id: notice.conversation_id,
          provider_started_at: notice.occurred_at,
          finalized_at: notice.finalized_at,
          sender: notice.sender,
          recipient: notice.recipient,
          subject: notice.subject,
          provider_notice_id: notice.provider_id,
          accepted_at: notice.accepted_at,
          verified_live_record: true,
        }
      : {
          source: 'native_mcp_event',
          call_sid: callSid,
          conversation_id: conversation.id,
          verified_live_record: true,
        }
  }
  const { data: thread, error: threadError } = await supabase
    .from('telegram_relay_threads')
    .select('business_number')
    .eq('phone', conversation.phone_number)
    .maybeSingle()
  if (threadError) throw threadError
  const { data: media, error: mediaError } = input.media_ids.length
    ? await supabase
        .from('ops_customer_media')
        .select('id, conversation_id, content_type, category, status')
        .in('id', input.media_ids)
        .eq('conversation_id', input.conversation_id)
        .eq('status', 'available')
    : { data: [], error: null }
  if (mediaError) throw mediaError
  if ((media || []).length !== input.media_ids.length) {
    throw new Error('Every attachment must be available in this conversation')
  }
  return storePreview({
    actor,
    actionType: 'conversation.send',
    requiredScope: 'customer:contact',
    idempotencyKey: input.idempotency_key,
    payload: {
      conversation_id: input.conversation_id,
      body: input.body.trim(),
      media_ids: input.media_ids,
      expected_updated_at: conversation.updated_at,
      ...(callSid ? { missed_call_sid: callSid } : {}),
    },
    preview: {
      action: input.media_ids.length
        ? 'Send customer MMS'
        : 'Send customer SMS',
      conversation_id: input.conversation_id,
      to: conversation.phone_number,
      from: thread?.business_number || 'configured Sightings messaging sender',
      body: input.body.trim(),
      attachments: media || [],
      ...(followUpEvidence
        ? { missed_call_follow_up_evidence: followUpEvidence }
        : {}),
      effects: [
        'Contacts this customer immediately through Twilio.',
        'Uses the original business number when Sightings has retained it.',
        'Appends the provider-confirmed outbound message to the conversation.',
        'Does not post a bot message to Telegram as a substitute for SMS.',
      ],
    },
    supabase,
  })
}

export async function previewAppointmentCreate(
  input: {
    customer: {
      first_name: string
      last_name: string
      email: string
      phone: string
    }
    address: {
      street_1: string
      street_2?: string
      city: string
      state: string
      zip_code: string
    }
    appointment_date: string
    start_time: string
    line_items: Array<{ service_id: string; quantity: number }>
    assigned_staff_user_id?: string
    lead_source: string
    lead_source_detail?: string | null
    accepted_minimum_charge: boolean
    gap_offer_id?: string
    approve_alternate_offer?: boolean
    notify_customer: boolean
    notify_internal: boolean
    sync_quickbooks: boolean
    expects_gift_card?: boolean
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  requireScope(actor, 'finance:write')
  if (input.notify_customer) requireScope(actor, 'customer:contact')

  const supabase = client(supplied)
  const bookingInput = {
    supabase,
    customer: {
      ...input.customer,
      phone: normalizeOpsPhone(input.customer.phone),
    },
    address: input.address,
    appointment_date: input.appointment_date,
    start_time: input.start_time,
    line_items: input.line_items,
    booking_mode: 'direct' as const,
    booking_channel: 'ai_agent' as const,
    source_label: 'Dot MCP',
    lead_source: input.lead_source,
    lead_source_detail: input.lead_source_detail || null,
    actor_label: `MCP (${actor.label})`,
    admin_heading: 'MCP booking',
    accepted_minimum_charge: input.accepted_minimum_charge,
    gap_offer_id: input.gap_offer_id,
    approve_alternate_offer: input.approve_alternate_offer,
    assigned_staff_user_id: input.assigned_staff_user_id || null,
    notify_customer: input.notify_customer,
    notify_internal: input.notify_internal,
    sync_quickbooks: input.sync_quickbooks,
    ...(input.expects_gift_card !== undefined && {
      expects_gift_card: input.expects_gift_card,
    }),
  }
  const planned = await createAiStyleBooking({
    ...bookingInput,
    preview_only: true,
  })
  if (!planned.ok) throw new Error(planned.error)

  const requiredScopes = [
    'business:write',
    'finance:write',
    ...(input.notify_customer ? ['customer:contact'] : []),
  ]
  return storePreview({
    actor,
    actionType: 'appointment.create',
    requiredScope: 'business:write',
    idempotencyKey: input.idempotency_key,
    payload: {
      booking: {
        customer: bookingInput.customer,
        address: bookingInput.address,
        appointment_date: bookingInput.appointment_date,
        start_time: bookingInput.start_time,
        line_items: bookingInput.line_items,
        booking_mode: bookingInput.booking_mode,
        booking_channel: bookingInput.booking_channel,
        source_label: bookingInput.source_label,
        lead_source: bookingInput.lead_source,
        lead_source_detail: bookingInput.lead_source_detail,
        actor_label: bookingInput.actor_label,
        admin_heading: bookingInput.admin_heading,
        accepted_minimum_charge: bookingInput.accepted_minimum_charge,
        gap_offer_id: bookingInput.gap_offer_id,
        approve_alternate_offer: bookingInput.approve_alternate_offer,
        assigned_staff_user_id: bookingInput.assigned_staff_user_id,
        notify_customer: bookingInput.notify_customer,
        notify_internal: bookingInput.notify_internal,
        sync_quickbooks: bookingInput.sync_quickbooks,
        ...(bookingInput.expects_gift_card !== undefined && {
          expects_gift_card: bookingInput.expects_gift_card,
        }),
      },
      expected_plan: planned,
      required_scopes: requiredScopes,
    },
    preview: {
      action: 'Book service appointment',
      customer: bookingInput.customer,
      address: bookingInput.address,
      schedule: {
        date: planned.appointment_date,
        start_time: planned.start_time,
        end_time: planned.end_time,
        technician_id: planned.assigned_staff_user_id,
        technician_name: planned.technician_name,
      },
      line_items: planned.line_items,
      subtotal: planned.subtotal,
      discount: planned.discount_applied,
      discount_metadata: planned.discount_metadata || null,
      total: planned.total,
      expects_gift_card: bookingInput.expects_gift_card ?? false,
      effects: [
        'Creates or reuses the customer and service address.',
        'Creates a booked service appointment and draft invoice.',
        planned.side_effects.quickbooks_sync
          ? 'Queues and attempts the existing QuickBooks synchronization.'
          : 'Does not synchronize QuickBooks.',
        planned.side_effects.customer_notification
          ? 'Immediately runs the existing customer booking confirmation workflow.'
          : 'Does not contact the customer.',
        planned.side_effects.internal_notifications
          ? 'Sends the existing staff SMS, push, Telegram, and reminder notifications.'
          : 'Does not send internal booking notifications.',
      ],
    },
    supabase,
  })
}

export async function previewAppointmentLeadSource(
  input: AppointmentLeadSourceInput & { idempotency_key: string },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  const supabase = client(supplied)
  const { idempotency_key, ...request } = input
  const { current, before, changes } = await prepareAppointmentLeadSource(
    supabase,
    request,
  )
  return storePreview({
    actor,
    supabase,
    actionType: 'appointment.lead_source',
    requiredScope: 'business:write',
    idempotencyKey: idempotency_key,
    payload: { request, changes, expected_updated_at: current.updated_at },
    preview: {
      appointment_id: current.id,
      before,
      after: changes,
      customer_notification: false,
    },
  })
}

async function executeAppointmentLeadSource(
  payload: Record<string, any>,
  db: Db,
) {
  const prepared = await prepareAppointmentLeadSource(db, payload.request)
  if (
    prepared.current.updated_at !== payload.expected_updated_at ||
    payloadHash(prepared.changes) !== payloadHash(payload.changes)
  )
    throw new Error(
      'Appointment or lead source options changed after preview; preview again',
    )
  const appointment = await saveAppointmentLeadSource(db, prepared)
  return { appointment, customer_notification_sent: false }
}

export async function previewPaidReceipt(
  input: { invoice_id: string; idempotency_key: string },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'customer:contact')
  const supabase = client(supplied)
  const receipt = await preparePaidReceipt(supabase, input.invoice_id)
  return storePreview({
    actor,
    supabase,
    actionType: 'invoice.paid_receipt',
    requiredScope: 'customer:contact',
    idempotencyKey: input.idempotency_key,
    payload: {
      invoice_id: input.invoice_id,
      fingerprint: payloadHash(receipt),
    },
    preview: receipt.preview,
  })
}

async function executePaidReceipt(
  payload: Record<string, any>,
  db: Db,
  confirmationId: string,
) {
  const saved = await readPaidReceiptDelivery(db, confirmationId)
  if (saved) return saved
  const prepared = await preparePaidReceipt(db, payload.invoice_id)
  if (payloadHash(prepared) !== payload.fingerprint)
    throw new Error(
      'Paid receipt or recipient changed after preview; preview again',
    )
  return deliverPaidReceipt(db, prepared, confirmationId)
}

export async function previewWarrantyReturn(
  input: WarrantyReturnInput & { idempotency_key: string },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  if (!input.return_appointment_id) requireScope(actor, 'finance:write')
  const supabase = client(supplied)
  const { idempotency_key, ...request } = input
  const { plan, preview } = await prepareWarrantyReturn(supabase, request)
  return storePreview({
    actor,
    supabase,
    actionType: 'appointment.warranty_return',
    requiredScope: 'business:write',
    idempotencyKey: idempotency_key,
    payload: { request, plan },
    preview: {
      ...preview,
      customer_notification: false,
      photo_request: false,
      creates_appointment: !request.return_appointment_id,
    },
  })
}

async function executeWarrantyReturn(
  payload: Record<string, any>,
  actor: McpActor,
  db: Db,
) {
  if (!payload.request.return_appointment_id)
    requireScope(actor, 'finance:write')
  const { plan: fresh } = await prepareWarrantyReturn(db, payload.request)
  if (
    payloadHash({ ...fresh, calendar_version: null }) !==
    payloadHash({ ...payload.plan, calendar_version: null })
  )
    throw new Error(
      'Warranty appointment or availability changed; preview again',
    )
  return saveWarrantyReturn(db, fresh, actor.subject)
}

const pendingRescheduleAction = 'appointment.pending_reschedule'
export const managePendingRescheduleInput = z
  .strictObject({
    action: z.enum([
      'record_request',
      'record_offer',
      'decline_offer',
      'confirm_offer',
      'resolve',
    ]),
    appointment_id: z.uuid(),
    request_id: z.uuid(),
    expected_version: z.uuid().nullable(),
    evidence: z
      .object({
        channel: z.enum(['sms', 'email', 'call', 'staff_verified']),
        reference: z.string().trim().min(1).max(200),
      })
      .strict(),
    offer: rescheduleOfferSchema.optional(),
    customer_accepted: z.literal(true).optional(),
    resolution: z
      .enum(['original_reconfirmed', 'handled_separately'])
      .optional(),
  })
  .refine(
    ({ action, offer }) =>
      Boolean(offer) === ['record_offer', 'confirm_offer'].includes(action),
    {
      path: ['offer'],
      message: 'Supply the exact slot for recording or confirming an offer',
    },
  )
  .refine(
    ({ action, customer_accepted }) =>
      Boolean(customer_accepted) === (action === 'confirm_offer'),
    {
      path: ['customer_accepted'],
      message: 'Confirm only after explicit acceptance of the exact offer',
    },
  )
  .refine(
    ({ action, resolution }) => Boolean(resolution) === (action === 'resolve'),
    {
      path: ['resolution'],
      message: 'Supply the verified resolution when resolving the warning',
    },
  )

export async function managePendingReschedule(
  input: z.infer<typeof managePendingRescheduleInput>,
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'business:write')
  const supabase = client(supplied)
  const { request_id, ...command } = input
  const hash = payloadHash(command)
  const { data: saved, error: receiptError } = await supabase
    .from('mcp_action_previews')
    .select('payload_hash,result')
    .eq('actor_user_id', actor.subject)
    .eq('action_type', pendingRescheduleAction)
    .eq('idempotency_key', request_id)
    .maybeSingle()
  if (receiptError) throw receiptError
  if (saved) {
    if (saved.payload_hash !== hash)
      throw new Error(
        'Request ID belongs to a different pending reschedule action',
      )
    return saved.result
  }

  let calendarVersion: string | null = null
  if (input.action === 'confirm_offer' && input.offer) {
    const { offer } = input
    const { data: snapshot, error } = await supabase.rpc(
      'preview_outreach_measurement_context',
      {
        p_date: offer.appointment_date,
        p_identity: { mode: 'new_customer', customer: {} },
      },
    )
    if (error || !snapshot?.version || !snapshot?.context)
      throw new Error('Calendar validation is unavailable')

    const calendar = snapshot.context as MeasurementContext
    const member = calendar.staff.find(
      (staff) => staff.id === offer.staff_user_id,
    )
    const daily = calendar.daily.find((day) => day.staff_user_id === member?.id)
    if (member && (daily?.is_open ?? member.default_open)) {
      const belongsToStaff = (id: string | null) => !id || id === member.id
      const templates = calendar.templates.filter((row) =>
        belongsToStaff(row.staff_user_id),
      )
      const specific = templates.filter(
        (row) => row.staff_user_id === member.id,
      )
      const slots = getAvailableSlots({
        date: offer.appointment_date,
        requiredMinutes:
          timeToMinutes(offer.end_time) - timeToMinutes(offer.start_time),
        requestedStartTime: offer.start_time,
        maxResults: 1,
        templates: specific.length ? specific : templates,
        overrides: calendar.overrides.filter((row) =>
          belongsToStaff(row.staff_user_id),
        ),
        appointments: [
          ...(
            calendar.appointments as (MeasurementContext['appointments'][number] & {
              id: string
            })[]
          )
            .filter(
              (row) =>
                row.id !== input.appointment_id &&
                belongsToStaff(row.assigned_staff_user_id),
            )
            .map((row) => ({
              ...row,
              status: row.status === 'pending_approval' ? 'booked' : row.status,
            })),
          ...calendarEventsToAppointmentWindows(
            offer.appointment_date,
            calendar.events.filter(
              (row) =>
                belongsToStaff(row.assigned_staff_user_id) ||
                row.assigned_staff_user_id === member.user_id,
            ),
          ),
        ],
      })
      if (
        slots.some(
          (slot) =>
            slot.start_time.slice(0, 5) === offer.start_time &&
            slot.end_time.slice(0, 5) === offer.end_time,
        )
      ) {
        calendarVersion = snapshot.version
      }
    }
  }

  const { data, error } = await supabase.rpc('mcp_manage_pending_reschedule', {
    p_actor_id: actor.subject,
    p_request_id: request_id,
    p_payload_hash: hash,
    p_command: command,
    p_calendar_version: calendarVersion,
  })
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    throw new Error(
      'Pending rescheduling is unavailable until its database migration is applied',
    )
  }
  if (error) throw new Error(error.message)
  return data
}

export async function previewAppointmentUpdate(
  input: {
    appointment_id: string
    appointment_date?: string
    start_time?: string
    assigned_staff_user_id?: string | null
    internal_notes?: string | null
    expects_gift_card?: boolean
    cancel?: boolean
    park_on_cancel?: boolean
    notify_customer?: boolean
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  if (input.notify_customer) {
    throw new Error(
      'Customer notification is not enabled for MCP appointment changes yet; preview again with notify_customer=false',
    )
  }
  const supabase = client(supplied)
  const { data: appointment, error } = await supabase
    .from('ops_appointments')
    .select(
      '*, ops_customers!ops_appointments_customer_id_fkey(full_name, first_name, phone, email, email_opt_out), ops_service_addresses(street_1, city, state, zip_code)',
    )
    .eq('id', input.appointment_id)
    .maybeSingle()
  if (error) throw error
  if (!appointment || appointment.kind === 'estimate') {
    throw new Error('Service appointment not found')
  }
  const currentExpectsGiftCard = appointment.expects_gift_card === true
  const next = {
    appointment_date: input.appointment_date || appointment.appointment_date,
    start_time: input.start_time || String(appointment.start_time).slice(0, 5),
    assigned_staff_user_id:
      input.assigned_staff_user_id === undefined
        ? appointment.assigned_staff_user_id
        : input.assigned_staff_user_id,
    internal_notes:
      input.internal_notes === undefined
        ? appointment.internal_notes
        : input.internal_notes,
    ...(input.expects_gift_card !== undefined && {
      expects_gift_card: input.expects_gift_card,
    }),
    status: input.cancel ? 'cancelled' : appointment.status,
  }
  const scheduleChanged =
    next.appointment_date !== appointment.appointment_date ||
    next.start_time !== String(appointment.start_time).slice(0, 5) ||
    next.assigned_staff_user_id !== appointment.assigned_staff_user_id
  if (!input.cancel && scheduleChanged && appointment.pending_reschedule)
    throw new Error(
      'Confirm the exact pending offer with manage_pending_reschedule before moving this appointment',
    )
  const customer = one(appointment.ops_customers)
  const address = one(appointment.ops_service_addresses)
  return storePreview({
    actor,
    actionType: 'appointment.update',
    requiredScope: 'business:write',
    idempotencyKey: input.idempotency_key,
    payload: {
      appointment_id: input.appointment_id,
      ...next,
      cancel: Boolean(input.cancel),
      park_on_cancel: input.park_on_cancel !== false,
      notify_customer: Boolean(input.notify_customer),
      expected_updated_at: appointment.updated_at,
    },
    preview: {
      action: input.cancel
        ? 'Cancel appointment'
        : scheduleChanged
          ? 'Reschedule or reassign appointment'
          : input.expects_gift_card !== undefined
            ? 'Update appointment details'
            : 'Update appointment notes',
      appointment_id: appointment.id,
      customer,
      address,
      before: {
        appointment_date: appointment.appointment_date,
        start_time: appointment.start_time,
        end_time: appointment.end_time,
        assigned_staff_user_id: appointment.assigned_staff_user_id,
        status: appointment.status,
        internal_notes: appointment.internal_notes,
        expects_gift_card: currentExpectsGiftCard,
      },
      after: {
        ...next,
        expects_gift_card: next.expects_gift_card ?? currentExpectsGiftCard,
      },
      effects: input.cancel
        ? [
            input.park_on_cancel === false
              ? 'Marks the appointment cancelled and leaves the cancelled block on the calendar.'
              : 'Marks the appointment cancelled and parks it off the calendar for possible rebooking.',
            input.notify_customer
              ? `Immediately sends the existing cancellation SMS/email workflow to ${customer?.phone || customer?.email || 'the customer contact on file'}.`
              : 'Does not notify the customer.',
          ]
        : [
            scheduleChanged
              ? 'Rechecks the selected technician/time against the live staff calendar before writing.'
              : 'Does not change the calendar.',
            input.notify_customer && scheduleChanged
              ? 'Immediately runs the existing job-rescheduled customer communication templates after the change.'
              : 'Does not notify the customer.',
          ],
    },
    supabase,
  })
}

export async function previewEstimateSave(
  input: {
    estimate_id?: string
    customer_id?: string
    service_address_id?: string
    appointment_date?: string
    start_time?: string
    end_time?: string
    assigned_staff_user_id?: string | null
    internal_notes?: string | null
    line_items?: Array<{
      service_id?: string | null
      description: string
      quantity: number
      unit_price: number
    }>
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  const supabase = client(supplied)
  const existing = input.estimate_id
    ? await supabase
        .from('ops_appointments')
        .select(
          'id, kind, customer_id, service_address_id, appointment_date, start_time, end_time, assigned_staff_user_id, internal_notes, estimate_status, quoted_total, updated_at, ops_appointment_line_items(id, service_catalog_item_id, name_snapshot, quantity, unit_price, line_total, notes)',
        )
        .eq('id', input.estimate_id)
        .eq('kind', 'estimate')
        .maybeSingle()
    : { data: null, error: null }
  if (existing.error) throw existing.error
  if (input.estimate_id && !existing.data) throw new Error('Estimate not found')
  if (!input.estimate_id && (!input.customer_id || !input.service_address_id)) {
    throw new Error(
      'customer_id and service_address_id are required for a new estimate',
    )
  }
  const customerId = input.customer_id || existing.data?.customer_id
  const addressId =
    input.service_address_id || existing.data?.service_address_id
  if (!customerId || !addressId) {
    throw new Error('Estimate customer and service address are required')
  }
  const [{ data: customer, error: customerError }, addressResult] =
    await Promise.all([
      supabase
        .from('ops_customers')
        .select('id, full_name, business_name, email, phone')
        .eq('id', customerId)
        .maybeSingle(),
      supabase
        .from('ops_service_addresses')
        .select('id, customer_id, street_1, city, state, zip_code')
        .eq('id', addressId)
        .eq('customer_id', customerId)
        .maybeSingle(),
    ])
  if (customerError) throw customerError
  if (addressResult.error) throw addressResult.error
  if (!customer) throw new Error('Estimate customer not found')
  if (!addressResult.data) {
    throw new Error('Estimate service address does not belong to the customer')
  }
  if (!input.estimate_id && !input.assigned_staff_user_id) {
    throw new Error('assigned_staff_user_id is required for a new estimate')
  }
  const serviceIds = (input.line_items || [])
    .map((line) => line.service_id)
    .filter((id): id is string => Boolean(id))
  if (serviceIds.length > 0) {
    const { data: services, error: serviceError } = await supabase
      .from('service_catalog_items')
      .select('id')
      .in('id', serviceIds)
      .eq('is_active', true)
    if (serviceError) throw serviceError
    if (
      new Set((services || []).map((service) => service.id)).size !==
      new Set(serviceIds).size
    ) {
      throw new Error(
        'Every estimate service must reference an active catalog item',
      )
    }
  }
  const lines =
    input.line_items || existing.data?.ops_appointment_line_items || []
  assertSupportedGapEstimate(
    lines,
    input.internal_notes === undefined
      ? existing.data?.internal_notes
      : input.internal_notes,
  )
  const total = lines.reduce(
    (sum, line) =>
      sum + Number(line.quantity || 0) * Number(line.unit_price || 0),
    0,
  )
  const payload = {
    estimate_id: input.estimate_id || null,
    customer_id: customerId,
    service_address_id: addressId,
    appointment_date: input.appointment_date || existing.data?.appointment_date,
    start_time: input.start_time || existing.data?.start_time,
    end_time: input.end_time || existing.data?.end_time,
    assigned_staff_user_id:
      input.assigned_staff_user_id === undefined
        ? existing.data?.assigned_staff_user_id || null
        : input.assigned_staff_user_id,
    internal_notes:
      input.internal_notes === undefined
        ? existing.data?.internal_notes || null
        : input.internal_notes,
    line_items: input.line_items || null,
    quoted_total: Number(total.toFixed(2)),
    expected_updated_at: existing.data?.updated_at || null,
    schedule_changed:
      !existing.data ||
      input.appointment_date !== undefined ||
      input.start_time !== undefined ||
      input.end_time !== undefined ||
      input.assigned_staff_user_id !== undefined,
  }
  return storePreview({
    actor,
    actionType: 'estimate.save',
    requiredScope: 'estimates:write',
    idempotencyKey: input.idempotency_key,
    payload,
    preview: {
      action: input.estimate_id
        ? 'Revise saved estimate'
        : 'Create draft estimate',
      estimate_id: input.estimate_id || null,
      customer,
      address: addressResult.data,
      before: existing.data,
      after: payload,
      effects: [
        'Writes a draft estimate and its line items in Sightings.',
        'Does not email, text, accept, convert, or book the estimate.',
        'Does not create or publish an invoice.',
      ],
    },
    supabase,
  })
}

export async function previewEstimateDecision(
  input: {
    estimate_id: string
    decision: 'accepted' | 'declined'
    reason?: string | null
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  const supabase = client(supplied)
  const { data: estimate, error } = await supabase
    .from('ops_appointments')
    .select(
      'id, kind, estimate_status, converted_appointment_id, quoted_total, updated_at, ops_customers!ops_appointments_customer_id_fkey(id, full_name, business_name), ops_service_addresses(street_1, city, state, zip_code)',
    )
    .eq('id', input.estimate_id)
    .eq('kind', 'estimate')
    .maybeSingle()
  if (error) throw error
  if (!estimate) throw new Error('Estimate not found')
  if (
    estimate.converted_appointment_id ||
    estimate.estimate_status === 'converted'
  ) {
    throw new Error('A converted estimate cannot be accepted or declined')
  }
  const previousStatus = estimate.estimate_status || 'draft'
  return storePreview({
    actor,
    actionType: 'estimate.decision',
    requiredScope: 'estimates:write',
    idempotencyKey: input.idempotency_key,
    payload: {
      estimate_id: input.estimate_id,
      decision: input.decision,
      reason: input.reason || null,
      expected_status: previousStatus,
      expected_updated_at: estimate.updated_at,
    },
    preview: {
      action: `Mark estimate ${input.decision}`,
      estimate_id: input.estimate_id,
      customer: one(estimate.ops_customers),
      address: one(estimate.ops_service_addresses),
      quoted_total: Number(estimate.quoted_total || 0),
      before: { estimate_status: previousStatus },
      after: { estimate_status: input.decision },
      reason: input.reason || null,
      effects: [
        `Marks this saved estimate ${input.decision}.`,
        'Records the confirmed status transition in Sightings history.',
        'Does not contact the customer or owner.',
        'Does not book work, convert the estimate, or create an invoice.',
      ],
    },
    supabase,
  })
}

export async function previewEstimateSend(
  input: {
    estimate_id: string
    reopen: boolean
    reason?: string | null
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'estimates:write')
  requireScope(actor, 'customer:contact')
  const supabase = client(supplied)
  const decisionExpiresAt = new Date(
    Date.now() + 30 * 24 * 60 * 60_000,
  ).toISOString()
  const prepared = await prepareEstimateQuote({
    supabase,
    estimateId: input.estimate_id,
    publicOrigin: APP_ORIGIN,
    decisionExpiresAt,
  })
  if (prepared.needs_reopen && !input.reopen) {
    throw new Error(
      'This estimate was already accepted or declined; set reopen=true and give a reason to request a new decision',
    )
  }
  if (
    prepared.needs_reopen &&
    (!input.reason?.trim() || input.reason.trim().length > 1000)
  ) {
    throw new Error('A reopen reason of 1-1000 characters is required')
  }
  const providerIdempotencyKey = `mcp-estimate-quote/${createHash('sha256')
    .update(`${input.estimate_id}:${input.idempotency_key}`)
    .digest('hex')}`
  return storePreview({
    actor,
    actionType: 'estimate.send',
    requiredScope: 'customer:contact',
    idempotencyKey: input.idempotency_key,
    payload: {
      estimate_id: input.estimate_id,
      reopen: input.reopen,
      reason: input.reason?.trim() || null,
      decision_expires_at: decisionExpiresAt,
      expected_email: prepared.recipient.toLowerCase(),
      expected_total: prepared.total,
      expected_status: prepared.previous_status,
      expected_updated_at: prepared.estimate_updated_at,
      expected_fingerprint: prepared.preview_fingerprint,
      provider_idempotency_key: providerIdempotencyKey,
      required_scopes: ['estimates:write', 'customer:contact'],
    },
    preview: {
      action: prepared.needs_reopen
        ? 'Reopen and send estimate email'
        : 'Send estimate email',
      estimate_id: input.estimate_id,
      to: prepared.recipient,
      subject: prepared.subject,
      body_text: prepared.body_text,
      total: prepared.total,
      current_status: prepared.previous_status,
      reopen_reason: input.reason?.trim() || null,
      decision_link_expires_at: decisionExpiresAt,
      preview_fingerprint: prepared.preview_fingerprint,
      effects: [
        'Immediately sends this exact estimate email through Resend.',
        'Includes the existing signed customer accept link with a 30-day expiration.',
        'Marks the estimate sent after provider acceptance and records email/status history when possible.',
        'Does not book work, convert the estimate, publish an invoice, or collect payment.',
      ],
    },
    supabase,
  })
}

export async function previewEstimateConversion(
  input: {
    estimate_id: string
    appointment_date: string
    start_time: string
    end_time?: string | null
    assigned_staff_user_id: string
    discount_amount: number
    gap_offer_id?: string
    approve_alternate_offer?: boolean
    notify_customer: boolean
    sync_quickbooks: boolean
    idempotency_key: string
  },
  actor: McpActor,
  supplied?: Db,
) {
  requireScope(actor, 'estimates:write')
  requireScope(actor, 'business:write')
  requireScope(actor, 'finance:write')
  if (input.notify_customer) requireScope(actor, 'customer:contact')
  const supabase = client(supplied)
  const prepared = await prepareEstimateConversion({
    supabase,
    estimateId: input.estimate_id,
    appointmentDate: input.appointment_date,
    startTime: input.start_time,
    endTime: input.end_time,
    assignedStaffUserId: input.assigned_staff_user_id,
    discountAmount: input.discount_amount,
    gapOfferId: input.gap_offer_id,
    approveAlternateOffer: input.approve_alternate_offer,
    allowConflict: false,
    notifyCustomer: input.notify_customer,
    syncQuickBooks: input.sync_quickbooks,
  })
  const requiredScopes = [
    'estimates:write',
    'business:write',
    'finance:write',
    ...(input.notify_customer ? ['customer:contact'] : []),
  ]
  return storePreview({
    actor,
    actionType: 'estimate.convert',
    requiredScope: 'business:write',
    idempotencyKey: input.idempotency_key,
    payload: {
      prepared,
      notify_customer: input.notify_customer,
      sync_quickbooks: input.sync_quickbooks,
      required_scopes: requiredScopes,
    },
    preview: {
      action: 'Convert estimate to booked work',
      estimate_id: prepared.estimate_id,
      customer: prepared.customer,
      address: prepared.address,
      technician: {
        id: prepared.assigned_staff_user_id,
        name: prepared.technician_name,
      },
      time_window: {
        date: prepared.appointment_date,
        start_time: prepared.start_time,
        end_time: prepared.end_time,
        timezone: 'America/Denver',
      },
      line_items: prepared.line_items,
      subtotal: prepared.subtotal,
      discount_amount: prepared.discount_amount,
      discount_metadata: prepared.discount_metadata || null,
      total: prepared.total,
      current_estimate_status: prepared.expected_status,
      notify_customer: input.notify_customer,
      sync_quickbooks: input.sync_quickbooks,
      preview_fingerprint: prepared.preview_fingerprint,
      effects: [
        'Atomically creates one booked service appointment, copied line items, one draft invoice, invoice lines, and status history.',
        'Marks the source estimate converted only if every core database write succeeds.',
        input.notify_customer
          ? 'After the database commit, runs the existing scheduled-job communication workflow; delivery may contact the customer and staff according to current templates and preferences.'
          : 'Does not contact the customer or staff.',
        input.sync_quickbooks
          ? 'After the database commit, queues/synchronizes the created customer, appointment, and invoice with the existing QuickBooks workflow.'
          : 'Does not request QuickBooks synchronization.',
        'Does not publish or collect payment for the draft invoice.',
      ],
    },
    supabase,
  })
}

async function executeCustomerUpdate(
  payload: Record<string, any>,
  supabase: Db,
) {
  const { data: current, error: currentError } = await supabase
    .from('ops_customers')
    .select('id, phone, full_name, business_name, updated_at')
    .eq('id', payload.customer_id)
    .maybeSingle()
  if (currentError) throw currentError
  if (!current) throw new Error('Customer not found')
  if (current.updated_at !== payload.expected_customer_updated_at) {
    throw new Error('Customer changed after preview; preview again')
  }
  const customerChanges = payload.customer || {}
  const updates: Record<string, unknown> = {}
  for (const key of [
    'first_name',
    'last_name',
    'full_name',
    'business_name',
    'email',
    'phone',
    'notes',
    'email_opt_out',
  ]) {
    if (Object.prototype.hasOwnProperty.call(customerChanges, key)) {
      updates[key] = customerChanges[key] === '' ? null : customerChanges[key]
    }
  }
  if (
    !Object.prototype.hasOwnProperty.call(customerChanges, 'full_name') &&
    (Object.prototype.hasOwnProperty.call(customerChanges, 'first_name') ||
      Object.prototype.hasOwnProperty.call(customerChanges, 'last_name'))
  ) {
    updates.full_name = [customerChanges.first_name, customerChanges.last_name]
      .filter(Boolean)
      .join(' ')
  }

  let blacklistUpdate: { id: string; phone: string; name: string } | undefined
  const blacklistProfileChanged = [
    'phone',
    'full_name',
    'first_name',
    'last_name',
    'business_name',
  ].some((key) => Object.prototype.hasOwnProperty.call(customerChanges, key))
  if (blacklistProfileChanged) {
    const oldPhone = normalizePhone(String(current.phone || ''))
    const { data: blacklistEntry, error: blacklistError } =
      oldPhone.length === 10
        ? await supabase
            .from('blacklist')
            .select('id')
            .eq('phone', oldPhone)
            .maybeSingle()
        : { data: null, error: null }
    if (blacklistError) throw blacklistError
    if (blacklistEntry) {
      const nextPhone = normalizePhone(
        String(
          customerChanges.phone !== undefined
            ? customerChanges.phone
            : current.phone || '',
        ),
      )
      if (nextPhone.length !== 10) {
        throw new Error('A blacklisted customer must keep a valid phone number')
      }
      if (nextPhone !== oldPhone) {
        const { data: conflict, error: conflictError } = await supabase
          .from('blacklist')
          .select('id')
          .eq('phone', nextPhone)
          .maybeSingle()
        if (conflictError) throw conflictError
        if (conflict && conflict.id !== blacklistEntry.id) {
          throw new Error('The new phone number is already blacklisted')
        }
      }
      blacklistUpdate = {
        id: blacklistEntry.id,
        phone: nextPhone,
        name: String(
          customerChanges.business_name ||
            customerChanges.full_name ||
            updates.full_name ||
            current.business_name ||
            current.full_name,
        ),
      }
    }
  }

  let addressId: string | null = null
  let addressChanges: Record<string, unknown> = {}
  let locationChanged = false
  if (payload.address?.id) {
    const { data: address, error: addressError } = await supabase
      .from('ops_service_addresses')
      .select('id, updated_at')
      .eq('id', payload.address.id)
      .eq('customer_id', payload.customer_id)
      .maybeSingle()
    if (addressError) throw addressError
    if (!address) throw new Error('Service address not found')
    if (address.updated_at !== payload.expected_address_updated_at) {
      throw new Error('Service address changed after preview; preview again')
    }
    addressId = address.id
    for (const key of [
      'label',
      'street_1',
      'street_2',
      'city',
      'state',
      'zip_code',
      'gate_code',
      'notes',
    ]) {
      if (Object.prototype.hasOwnProperty.call(payload.address, key)) {
        addressChanges[key] =
          payload.address[key] === '' ? null : payload.address[key]
      }
    }
    locationChanged = invalidateGeocodeForAddressUpdate(addressChanges)
  }

  const { data, error: atomicError } = await supabase.rpc(
    'mcp_update_customer',
    {
      p_customer_id: payload.customer_id,
      p_expected_customer_updated_at: payload.expected_customer_updated_at,
      p_customer_changes: updates,
      p_address_id: addressId,
      p_expected_address_updated_at:
        addressId && payload.expected_address_updated_at
          ? payload.expected_address_updated_at
          : null,
      p_address_changes: addressChanges,
      p_blacklist_id: blacklistUpdate?.id || null,
      p_blacklist_phone: blacklistUpdate?.phone || null,
      p_blacklist_name: blacklistUpdate?.name || null,
    },
  )
  if (atomicError) throw atomicError

  const warnings: string[] = []
  if (locationChanged && addressId) {
    try {
      await queueGeocodeForStoredAddress(supabase, addressId)
    } catch (geocodeError) {
      console.error(
        '[mcp/customer] post-commit geocode queue failed:',
        geocodeError,
      )
      warnings.push(
        'The customer/address update committed, but geocoding could not be queued. Do not repeat the update; requeue geocoding for the address.',
      )
    }
  }
  return {
    ...(data as Record<string, unknown>),
    updated: true,
    warnings,
  }
}

async function executeConversationSend(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
  previewId: string,
) {
  if (payload.first_contact)
    return sendFirstCustomerMessage(supabase, previewId, actor.subject)
  const { data: conversation, error } = await supabase
    .from('conversations')
    .select('updated_at,phone_number')
    .eq('id', payload.conversation_id)
    .maybeSingle()
  if (error) throw error
  if (!conversation) throw new Error('Conversation not found')
  const unresolved = await supabase
    .from('mcp_first_message_attempts')
    .select('preview_id')
    .eq('phone', normalizeOpsPhone(conversation.phone_number))
    .in('status', ['sending', 'unknown'])
    .limit(1)
    .maybeSingle()
  if (unresolved.error) throw unresolved.error
  if (unresolved.data)
    throw new Error(
      'Unresolved first-contact attempt; reconcile provider outcome before another send',
    )
  const unresolvedCall = await supabase
    .from('call_follow_up_claims')
    .select('call_sid')
    .eq('phone', normalizeOpsPhone(conversation.phone_number))
    .in('status', ['sending', 'unknown'])
    .limit(1)
    .maybeSingle()
  if (unresolvedCall.error) throw unresolvedCall.error
  if (unresolvedCall.data)
    throw new Error(
      'Unresolved call follow-up attempt; reconcile provider outcome before another send',
    )
  if (conversation.updated_at !== payload.expected_updated_at) {
    throw new Error(
      'Conversation changed after preview; preview the reply again',
    )
  }
  const send = () =>
    sendConversationReply({
      supabase,
      conversationId: payload.conversation_id,
      message: payload.body,
      mediaIds: payload.media_ids,
      sentBy: actor.label,
      telegramMirrorLabel: 'Harry',
    })
  if (!payload.missed_call_sid) return send()
  const claim = await claimCallFollowUp(supabase, {
    phone: normalizeOpsPhone(conversation.phone_number),
    callSid: payload.missed_call_sid,
    conversationId: payload.conversation_id,
  })
  if (!claim)
    throw new Error('Missed-call follow-up is not eligible or already handled')
  return sendClaimedCallFollowUp(supabase, claim, send)
}

function clockMinutes(value: string) {
  const [hours, minutes] = String(value).split(':').map(Number)
  return hours * 60 + minutes
}

function addMinutes(value: string, minutes: number) {
  const total = clockMinutes(value) + minutes
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`
}

async function executeAppointmentCreate(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
) {
  for (const scope of payload.required_scopes || []) {
    requireScope(actor, String(scope))
  }
  const bookingInput: CreateAiStyleBookingInput = {
    ...payload.booking,
    supabase,
    actor_label: `MCP (${actor.label})`,
  }
  const planned = await createAiStyleBooking({
    ...bookingInput,
    preview_only: true,
  })
  if (!planned.ok) throw new Error(planned.error)
  if (
    !payload.expected_plan ||
    payloadHash(payload.expected_plan) !== payloadHash(planned)
  ) {
    throw new Error(
      'The technician, time, services, pricing, lead attribution, or effects changed after preview; preview again',
    )
  }

  return commitPlannedBooking(bookingInput, planned, actor.subject)
}

async function executeAppointmentUpdate(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
) {
  const { data: current, error } = await supabase
    .from('ops_appointments')
    .select('*')
    .eq('id', payload.appointment_id)
    .maybeSingle()
  if (error) throw error
  if (!current || current.kind === 'estimate')
    throw new Error('Appointment not found')
  if (current.updated_at !== payload.expected_updated_at) {
    throw new Error('Appointment changed after preview; preview again')
  }

  const scheduleChanged =
    payload.appointment_date !== current.appointment_date ||
    String(payload.start_time).slice(0, 5) !==
      String(current.start_time).slice(0, 5) ||
    payload.assigned_staff_user_id !== current.assigned_staff_user_id
  if (!payload.cancel && scheduleChanged && current.pending_reschedule)
    throw new Error(
      'Confirm the exact pending offer with manage_pending_reschedule before moving this appointment',
    )
  const duration = Math.max(
    15,
    clockMinutes(current.end_time) - clockMinutes(current.start_time),
  )
  let staffId = payload.assigned_staff_user_id
  if (scheduleChanged && !payload.cancel) {
    const prioritized = staffId
      ? null
      : await getStaffPrioritizedSlots({
          supabase,
          date: payload.appointment_date,
          requiredMinutes: duration,
          maxResults: 96,
          excludeAppointmentId: current.id,
        })
    const slots = staffId
      ? await getSlotsForStaff({
          supabase,
          date: payload.appointment_date,
          requiredMinutes: duration,
          staffUserId: staffId,
          maxResults: 96,
          excludeAppointmentId: current.id,
        })
      : prioritized?.slots || []
    const match = slots.find(
      (slot) =>
        String(slot.start_time).slice(0, 5) ===
        String(payload.start_time).slice(0, 5),
    )
    if (!match)
      throw new Error('The selected technician/time is no longer available')
    staffId = staffId || prioritized?.staffUserId || null
  }

  const nextStatus = payload.cancel ? 'cancelled' : current.status
  const nextEnd = scheduleChanged
    ? addMinutes(String(payload.start_time).slice(0, 5), duration)
    : current.end_time
  const now = new Date().toISOString()
  const { data: updated, error: updateError } = await supabase
    .from('ops_appointments')
    .update({
      appointment_date: payload.appointment_date,
      start_time: `${String(payload.start_time).slice(0, 5)}:00`,
      end_time: nextEnd,
      assigned_staff_user_id: staffId || null,
      internal_notes: payload.internal_notes || null,
      ...(typeof payload.expects_gift_card === 'boolean' && {
        expects_gift_card: payload.expects_gift_card,
      }),
      status: nextStatus,
      ...(payload.cancel && payload.park_on_cancel ? { parked_at: now } : {}),
      updated_at: now,
    })
    .eq('id', payload.appointment_id)
    .eq('updated_at', current.updated_at)
    .select(
      'id, appointment_date, start_time, end_time, assigned_staff_user_id, status, expects_gift_card, updated_at',
    )
    .single()
  if (updateError) throw updateError
  let statusHistoryRecorded = true
  if (current.status !== nextStatus) {
    const { error: eventError } = await supabase
      .from('ops_appointment_status_events')
      .insert({
        appointment_id: current.id,
        from_status: current.status,
        to_status: nextStatus,
        changed_by: actor.subject,
        notes: `Appointment updated through MCP by ${actor.label}`,
      })
    if (eventError) {
      statusHistoryRecorded = false
      console.error(
        '[mcp/appointment] appointment changed but status history failed:',
        eventError,
      )
    }
  }
  return {
    appointment: updated,
    customer_notification_requested: false,
    customer_notification_sent: false,
    status_history_recorded: statusHistoryRecorded,
    warning: statusHistoryRecorded
      ? null
      : 'The appointment changed, but its status-history row could not be recorded. Do not repeat the appointment change just to repair history.',
  }
}

async function executeEstimateSave(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
) {
  const estimateId = payload.estimate_id as string | null
  const { data: address, error: addressError } = await supabase
    .from('ops_service_addresses')
    .select('id')
    .eq('id', payload.service_address_id)
    .eq('customer_id', payload.customer_id)
    .maybeSingle()
  if (addressError) throw addressError
  if (!address) {
    throw new Error(
      'Estimate service address no longer belongs to the customer',
    )
  }
  const executeServiceIds = (payload.line_items || [])
    .map((line: Record<string, unknown>) => line.service_id)
    .filter(
      (id: unknown): id is string => typeof id === 'string' && id.length > 0,
    )
  if (executeServiceIds.length > 0) {
    const { data: services, error: serviceError } = await supabase
      .from('service_catalog_items')
      .select('id')
      .in('id', executeServiceIds)
      .eq('is_active', true)
    if (serviceError) throw serviceError
    if (
      new Set((services || []).map((service) => service.id)).size !==
      new Set(executeServiceIds).size
    ) {
      throw new Error('An estimate service is no longer active; preview again')
    }
  }
  if (payload.schedule_changed) {
    if (!payload.assigned_staff_user_id) {
      throw new Error('A scheduled estimate requires an assigned technician')
    }
    const start = String(payload.start_time).slice(0, 5)
    const end = String(payload.end_time).slice(0, 5)
    const requiredMinutes = clockMinutes(end) - clockMinutes(start)
    if (requiredMinutes < 15) {
      throw new Error(
        'Estimate end time must be at least 15 minutes after start',
      )
    }
    const slots = await getSlotsForStaff({
      supabase,
      date: payload.appointment_date,
      requiredMinutes,
      staffUserId: payload.assigned_staff_user_id,
      excludeAppointmentId: estimateId || undefined,
      maxResults: 96,
    })
    if (!slots.some((slot) => String(slot.start_time).slice(0, 5) === start)) {
      throw new Error('The estimate technician/time is no longer available')
    }
  }
  if (estimateId) {
    const { data: current, error } = await supabase
      .from('ops_appointments')
      .select('id, updated_at')
      .eq('id', estimateId)
      .eq('kind', 'estimate')
      .maybeSingle()
    if (error) throw error
    if (!current) throw new Error('Estimate not found')
    if (current.updated_at !== payload.expected_updated_at) {
      throw new Error('Estimate changed after preview; preview again')
    }
  }
  const { data, error } = await supabase.rpc('mcp_save_estimate', {
    p_estimate_id: estimateId,
    p_expected_updated_at: payload.expected_updated_at,
    p_payload: payload,
    p_actor_user_id: actor.subject,
  })
  if (error) throw error
  return data as Record<string, unknown>
}

async function executeEstimateDecision(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
) {
  const { data: current, error } = await supabase
    .from('ops_appointments')
    .select('id, estimate_status, converted_appointment_id, updated_at')
    .eq('id', payload.estimate_id)
    .eq('kind', 'estimate')
    .maybeSingle()
  if (error) throw error
  if (!current) throw new Error('Estimate not found')
  if (
    current.converted_appointment_id ||
    current.estimate_status === 'converted'
  ) {
    throw new Error('A converted estimate cannot be accepted or declined')
  }
  if (
    current.updated_at !== payload.expected_updated_at ||
    (current.estimate_status || 'draft') !== payload.expected_status
  ) {
    throw new Error('Estimate changed after preview; preview again')
  }

  const now = new Date().toISOString()
  const { data: updated, error: updateError } = await supabase
    .from('ops_appointments')
    .update({ estimate_status: payload.decision, updated_at: now })
    .eq('id', payload.estimate_id)
    .eq('kind', 'estimate')
    .eq('updated_at', payload.expected_updated_at)
    .select('id, estimate_status, updated_at')
    .maybeSingle()
  if (updateError) throw updateError
  if (!updated) throw new Error('Estimate changed during execution; check it')

  const { error: eventError } = await supabase
    .from('ops_appointment_status_events')
    .insert({
      appointment_id: payload.estimate_id,
      from_status: payload.expected_status,
      to_status: payload.decision,
      changed_by: actor.subject,
      notes: payload.reason
        ? `Estimate marked ${payload.decision} through MCP by ${actor.label}. Reason: ${payload.reason}`
        : `Estimate marked ${payload.decision} through MCP by ${actor.label}`,
    })
  if (eventError) {
    console.error(
      '[mcp/estimate] estimate changed but status history failed:',
      eventError,
    )
  }
  return {
    estimate: updated,
    customer_contacted: false,
    owner_notified: false,
    status_history_recorded: !eventError,
    warning: eventError
      ? 'The estimate status changed, but its status-history row could not be recorded. Do not repeat the decision just to repair history.'
      : null,
  }
}

async function executeEstimateSend(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
) {
  for (const scope of payload.required_scopes || []) {
    requireScope(actor, String(scope))
  }
  const prepared = await prepareEstimateQuote({
    supabase,
    estimateId: payload.estimate_id,
    publicOrigin: APP_ORIGIN,
    decisionExpiresAt: payload.decision_expires_at,
  })
  if (
    prepared.recipient.toLowerCase() !== payload.expected_email ||
    prepared.total !== payload.expected_total ||
    prepared.previous_status !== payload.expected_status ||
    prepared.estimate_updated_at !== payload.expected_updated_at ||
    prepared.preview_fingerprint !== payload.expected_fingerprint
  ) {
    throw new Error(
      'The recipient, status, pricing, line items, notes, or email language changed after preview; preview again',
    )
  }
  return deliverPreparedEstimateQuote({
    supabase,
    prepared,
    actorId: actor.subject,
    reopen: Boolean(payload.reopen),
    reason: payload.reason,
    providerIdempotencyKey: payload.provider_idempotency_key,
  })
}

async function executeEstimateConversion(
  payload: Record<string, any>,
  actor: McpActor,
  supabase: Db,
) {
  for (const scope of payload.required_scopes || []) {
    requireScope(actor, String(scope))
  }
  return executeAtomicEstimateConversion({
    supabase,
    prepared: payload.prepared as PreparedEstimateConversion,
    actorId: actor.subject,
    allowConflict: false,
    notifyCustomer: Boolean(payload.notify_customer),
    syncQuickBooks: Boolean(payload.sync_quickbooks),
  })
}

export async function executePreparedAction(
  input: {
    confirmation_id: string
    confirmed: true
    expected_action_type?: ActionType
  },
  actor: McpActor,
  supplied?: Db,
) {
  const supabase = client(supplied)
  const { data: action, error } = await supabase
    .from('mcp_action_previews')
    .select('*')
    .eq('id', input.confirmation_id)
    .eq('actor_user_id', actor.subject)
    .maybeSingle()
  if (error) throw error
  if (!action) throw new Error('Confirmation not found')
  if (
    input.expected_action_type &&
    action.action_type !== input.expected_action_type
  ) {
    throw new Error('Confirmation belongs to a different action tool')
  }
  requireScope(actor, action.required_scope)
  if (action.status === 'executed') return action.result
  if (
    action.action_type === 'invoice.paid_receipt' &&
    ['executing', 'failed'].includes(action.status)
  ) {
    const receipt = await readPaidReceiptDelivery(supabase, action.id)
    if (receipt) return receipt
  }
  if (action.status !== 'pending') {
    throw new Error(
      `Confirmation is ${action.status}; preview the action again`,
    )
  }
  if (new Date(action.expires_at).getTime() <= Date.now()) {
    await supabase
      .from('mcp_action_previews')
      .update({ status: 'expired', action_payload: {}, preview: {} })
      .eq('id', action.id)
    throw new Error('Confirmation expired; preview the action again')
  }
  if (payloadHash(action.action_payload) !== action.payload_hash) {
    throw new Error('Confirmation payload failed its integrity check')
  }
  const { data: claimed, error: claimError } = await supabase
    .from('mcp_action_previews')
    .update({ status: 'executing' })
    .eq('id', action.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (claimError) throw claimError
  if (!claimed) throw new Error('Action is already executing')

  let result: Record<string, unknown>
  try {
    if (action.action_type === 'fleet.driver') {
      result = await executeVehicleDriver(action.action_payload, supabase)
    } else if (action.action_type === 'customer.update') {
      result = await executeCustomerUpdate(action.action_payload, supabase)
    } else if (action.action_type === 'conversation.send') {
      result = await executeConversationSend(
        action.action_payload,
        actor,
        supabase,
        action.id,
      )
    } else if (action.action_type === 'appointment.create') {
      result = await executeAppointmentCreate(
        action.action_payload,
        actor,
        supabase,
      )
    } else if (action.action_type === 'appointment.lead_source') {
      result = await executeAppointmentLeadSource(
        action.action_payload,
        supabase,
      )
    } else if (action.action_type === 'invoice.paid_receipt') {
      result = await executePaidReceipt(
        action.action_payload,
        supabase,
        action.id,
      )
    } else if (action.action_type === 'appointment.warranty_return') {
      result = await executeWarrantyReturn(
        action.action_payload,
        actor,
        supabase,
      )
    } else if (action.action_type === 'appointment.update') {
      result = await executeAppointmentUpdate(
        action.action_payload,
        actor,
        supabase,
      )
    } else if (action.action_type === 'estimate.save') {
      result = await executeEstimateSave(action.action_payload, actor, supabase)
    } else if (action.action_type === 'estimate.decision') {
      result = await executeEstimateDecision(
        action.action_payload,
        actor,
        supabase,
      )
    } else if (action.action_type === 'estimate.send') {
      result = await executeEstimateSend(action.action_payload, actor, supabase)
    } else if (action.action_type === 'estimate.convert') {
      result = await executeEstimateConversion(
        action.action_payload,
        actor,
        supabase,
      )
    } else {
      throw new Error(`Unsupported action type: ${action.action_type}`)
    }
  } catch (executionError) {
    const message =
      executionError instanceof Error ? executionError.message : 'Action failed'
    await supabase
      .from('mcp_action_previews')
      .update({
        status: 'failed',
        error_message: message,
        ...(executionError instanceof FirstMessageOutcomeError
          ? { result: executionError.result }
          : {}),
        action_payload: {},
        preview: {},
      })
      .eq('id', action.id)
    await supabase.from('mcp_action_audit').insert({
      actor_user_id: actor.subject,
      preview_id: action.id,
      action_type: action.action_type,
      status: 'failed',
      payload_hash: action.payload_hash,
      result: {
        error: message,
        ...(executionError instanceof FirstMessageOutcomeError
          ? executionError.result
          : {}),
      },
    })
    throw executionError
  }

  const { error: auditError } = await supabase.from('mcp_action_audit').insert({
    actor_user_id: actor.subject,
    preview_id: action.id,
    action_type: action.action_type,
    status: 'executed',
    payload_hash: action.payload_hash,
    result,
  })
  const finalResult = auditError
    ? {
        ...result,
        audit_warning:
          'The business action completed, but the secondary audit row could not be written. The confirmation record remains the execution record.',
      }
    : result
  if (auditError) {
    console.error('[mcp/action] secondary audit insert failed:', auditError)
  }
  const executedAt = new Date().toISOString()
  const { error: finishError } = await supabase
    .from('mcp_action_previews')
    .update({
      status: 'executed',
      executed_at: executedAt,
      result: finalResult,
      action_payload: {},
      preview: {},
    })
    .eq('id', action.id)
  if (finishError) {
    console.error(
      '[mcp/action] action completed but confirmation finalization failed:',
      finishError,
    )
    throw new Error(
      'The business action completed, but its confirmation record could not be finalized. Do not retry; inspect the action audit first.',
    )
  }
  return finalResult
}
