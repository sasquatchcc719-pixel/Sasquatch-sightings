import type { SupabaseClient } from '@supabase/supabase-js'
import { mountainDateKey } from './calendar-dates'
import {
  applyAppointmentBuffer,
  addMinutesToTimeWithinDay,
} from './availability'
import { getAllStaffSlots } from './staff-availability'
import { isWarrantyAppointment } from './warranty-appointment'

export const warrantyDurations = [60, 90, 120, 180, 240] as const

const returnFields =
  'id, customer_id, service_address_id, service_concern_id, warranty_original_appointment_id, appointment_date, start_time, end_time, assigned_staff_user_id, status, payment_status, quoted_total, updated_at'
const linkableStatuses = [
  'booked',
  'confirmed',
  'on_my_way',
  'in_progress',
  'completed',
]

export type WarrantyReturnInput = {
  original_appointment_id?: string
  service_concern_id?: string
  return_appointment_id?: string
  appointment_date?: string
  start_time?: string
  assigned_staff_user_id?: string
  duration_minutes?: number
  notes?: string | null
}

async function calendarVersion(db: SupabaseClient, date: string) {
  const { data, error } = await db.rpc('phone_booking_calendar_version', {
    p_date: date,
    p_contact: {},
  })
  if (error) throw error
  if (typeof data !== 'string') throw new Error('Calendar snapshot unavailable')
  return data
}

export async function prepareWarrantyReturn(
  db: SupabaseClient,
  input: WarrantyReturnInput,
) {
  let concern = null
  const concernQuery = db
    .from('ops_service_concerns')
    .select('id, customer_id, appointment_id, status, category')
  if (input.service_concern_id || input.original_appointment_id) {
    const { data, error } = await (
      input.service_concern_id
        ? concernQuery.eq('id', input.service_concern_id)
        : concernQuery
            .eq('appointment_id', input.original_appointment_id)
            .not('status', 'in', '(resolved,declined)')
    ).maybeSingle()
    if (error) throw error
    concern = data
    if (input.service_concern_id && !concern)
      throw new Error('Warranty case not found')
  }
  const originalId = input.original_appointment_id || concern?.appointment_id
  if (!originalId)
    throw new Error('Identify the original completed appointment')
  const { data: original, error: originalError } = await db
    .from('ops_appointments')
    .select(
      `${returnFields}, kind, ops_customers!ops_appointments_customer_id_fkey(full_name, phone), ops_service_addresses(street_1, city, state, zip_code)`,
    )
    .eq('id', originalId)
    .maybeSingle()
  if (originalError) throw originalError
  if (
    !original ||
    original.kind !== 'service' ||
    original.status !== 'completed' ||
    !original.service_address_id
  )
    throw new Error(
      'Original completed service appointment with an address not found',
    )
  if (
    concern &&
    (concern.appointment_id !== original.id ||
      concern.customer_id !== original.customer_id ||
      concern.status !== 'approved_return')
  )
    throw new Error(
      'The warranty case must be approved for this original appointment',
    )

  const duplicates = db.from('ops_appointments').select('id')
  const { data: duplicate, error: duplicateError } = await (
    concern
      ? duplicates.or(
          `warranty_original_appointment_id.eq.${original.id},service_concern_id.eq.${concern.id}`,
        )
      : duplicates.eq('warranty_original_appointment_id', original.id)
  )
    .limit(1)
    .maybeSingle()
  if (duplicateError) throw duplicateError
  if (duplicate && duplicate.id !== input.return_appointment_id)
    throw new Error(`A warranty return is already linked: ${duplicate.id}`)

  const common = {
    original_appointment_id: original.id as string,
    original_updated_at: original.updated_at as string,
    service_concern_id: (concern?.id as string | undefined) ?? null,
    customer_id: original.customer_id as string,
    service_address_id: original.service_address_id as string,
  }
  const context = {
    customer: original.ops_customers,
    address: original.ops_service_addresses,
    original_appointment_id: original.id,
    service_concern_id: common.service_concern_id,
  }
  if (input.return_appointment_id) {
    const { data: existing, error } = await db
      .from('ops_appointments')
      .select(
        `${returnFields}, kind, ops_appointment_line_items(name_snapshot, service_catalog_items(slug))`,
      )
      .eq('id', input.return_appointment_id)
      .maybeSingle()
    if (error) throw error
    if (
      !existing ||
      existing.id === original.id ||
      existing.kind !== 'service' ||
      !linkableStatuses.includes(existing.status) ||
      existing.customer_id !== original.customer_id ||
      existing.service_address_id !== original.service_address_id ||
      existing.quoted_total == null ||
      Number(existing.quoted_total) !== 0 ||
      !isWarrantyAppointment(existing) ||
      (existing.service_concern_id &&
        existing.service_concern_id !== concern?.id) ||
      (existing.warranty_original_appointment_id &&
        existing.warranty_original_appointment_id !== original.id)
    ) {
      throw new Error(
        'The existing return must be a $0 warranty visit for the same customer and address',
      )
    }
    return {
      plan: {
        ...common,
        return_appointment_id: existing.id as string,
        return_updated_at: existing.updated_at as string,
      },
      preview: {
        ...context,
        action: 'Link existing warranty return',
        appointment: existing,
        total: 0,
      },
    }
  }

  const date = input.appointment_date
  const start = input.start_time?.slice(0, 5)
  const duration = input.duration_minutes ?? 60
  if (
    !date ||
    date < mountainDateKey(new Date()) ||
    !start ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) ||
    !warrantyDurations.some((allowed) => allowed === duration)
  )
    throw new Error(
      'Choose a current or future appointment date, start time and supported warranty duration',
    )

  const customer = Array.isArray(original.ops_customers)
    ? original.ops_customers[0]
    : original.ops_customers
  if (customer?.phone) {
    const { data: blocked, error } = await db.rpc('is_phone_blacklisted', {
      p_phone: customer.phone,
    })
    if (error) throw error
    if (blocked)
      throw new Error(
        'This customer is blacklisted and cannot book appointments',
      )
  }
  const version = await calendarVersion(db, date)
  const minutes = applyAppointmentBuffer(duration)
  const slots = await getAllStaffSlots({
    supabase: db,
    date,
    requiredMinutes: minutes,
    maxResults: 1,
    requestedStartTime: start + ':00',
    readOnlyStrict: true,
  })
  const slot = slots.find(
    (person) =>
      (!input.assigned_staff_user_id ||
        person.staffUserId === input.assigned_staff_user_id) &&
      person.slots.some((time) => time.start_time === start + ':00'),
  )
  if (!slot)
    throw new Error('The technician is unavailable for the full warranty visit')
  if ((await calendarVersion(db, date)) !== version)
    throw new Error(
      'Calendar changed while checking availability; preview again',
    )

  const appointment = {
    appointment_date: date,
    start_time: start + ':00',
    end_time: addMinutesToTimeWithinDay(start, minutes),
    assigned_staff_user_id: slot.staffUserId,
    duration_minutes: duration,
    notes: input.notes || null,
  }
  return {
    plan: { ...common, ...appointment, calendar_version: version },
    preview: {
      ...context,
      action: 'Book $0 warranty return',
      appointment,
      technician: slot.staffName,
      invoice: { total: 0, payment_status: 'waived', quickbooks_sync: 'held' },
      total: 0,
    },
  }
}

export async function saveWarrantyReturn(
  db: SupabaseClient,
  plan: Awaited<ReturnType<typeof prepareWarrantyReturn>>['plan'] & {
    booking_channel?: string
  },
  actorId: string,
) {
  const { data, error } = await db.rpc('save_warranty_return', {
    p_plan: plan,
    p_actor: actorId,
  })
  if (error) throw error
  if (!data?.appointment?.id)
    throw new Error('Warranty return receipt unavailable')
  return data as {
    appointment: Record<string, unknown>
    invoice: Record<string, unknown> | null
    linked: boolean
  }
}
