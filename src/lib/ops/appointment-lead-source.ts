import type { SupabaseClient } from '@supabase/supabase-js'
import { isLeadSourceKey } from '@/lib/lead-sources'
import { normalizeLeadSourceForWrite } from '@/lib/server/lead-sources'

const appointmentFields =
  'id, kind, lead_source, lead_source_key, lead_source_detail, original_lead_source, partner_id, appointment_date, start_time, end_time, assigned_staff_user_id, status, quoted_total, payment_status, customer_id, updated_at, ops_appointment_line_items(id, service_catalog_item_id, name_snapshot, quantity, unit_price, line_total)'

export type AppointmentLeadSourceInput = {
  appointment_id: string
  lead_source_key?: string
  lead_source_detail?: string | null
}

export async function prepareAppointmentLeadSource(
  db: SupabaseClient,
  input: AppointmentLeadSourceInput,
) {
  const { data: current, error } = await db
    .from('ops_appointments')
    .select(appointmentFields)
    .eq('id', input.appointment_id)
    .maybeSingle()
  if (error) throw error
  if (!current || current.kind === 'estimate')
    throw new Error('Service appointment not found')
  if (
    input.lead_source_key !== undefined &&
    !isLeadSourceKey(input.lead_source_key)
  )
    throw new Error('Choose a valid lead source key')
  const key = input.lead_source_key ?? current.lead_source_key
  const detail =
    input.lead_source_detail !== undefined
      ? input.lead_source_detail
      : key === current.lead_source_key
        ? current.lead_source_detail
        : null
  const normalized = await normalizeLeadSourceForWrite({
    supabase: db,
    sourceKey: key,
    legacyValue: key ? null : current.lead_source,
    detail,
    requireActive: true,
    requirePublic: false,
  })
  if (!normalized.ok) throw new Error(normalized.error)
  const changes = {
    lead_source: normalized.source.lead_source,
    lead_source_key: normalized.source.source_key,
    lead_source_detail: normalized.source.lead_source_detail,
  }
  return {
    changes,
    current,
    before: {
      lead_source: current.lead_source,
      lead_source_key: current.lead_source_key,
      lead_source_detail: current.lead_source_detail,
    },
  }
}

export async function saveAppointmentLeadSource(
  db: SupabaseClient,
  prepared: Awaited<ReturnType<typeof prepareAppointmentLeadSource>>,
) {
  const { current, changes, before } = prepared
  if (
    before.lead_source === changes.lead_source &&
    before.lead_source_key === changes.lead_source_key &&
    before.lead_source_detail === changes.lead_source_detail
  )
    return current
  const { data, error } = await db
    .from('ops_appointments')
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq('id', current.id)
    .eq('updated_at', current.updated_at)
    .select(appointmentFields)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Appointment changed after preview; preview again')
  return data
}
