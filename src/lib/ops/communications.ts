import { sortLineItems } from '@/lib/ops/line-item-order'
import { Resend } from 'resend'
import { sendCustomerSMS, sendCustomerSMSWithResult } from '@/lib/twilio'
import { createAdminClient } from '@/supabase/server'
import { isDeliverableCustomerEmail } from '@/lib/ops/email'
import { isBlacklisted, normalizePhone } from '@/lib/blacklist'
import { isWarrantyAppointment } from '@/lib/ops/warranty-appointment'
import { createCustomerArrivalUrl } from './customer-arrival'

export const OPS_TEMPLATE_KEYS = [
  'job_scheduled_sms',
  'job_scheduled_warranty_sms',
  'on_my_way_sms',
  'on_my_way_estimate_sms',
  'on_my_way_warranty_sms',
  'job_finished_sms',
  'job_finished_warranty_sms',
  'job_rescheduled_sms',
  'job_rescheduled_warranty_sms',
  'job_rescheduled_email',
  'job_rescheduled_warranty_email',
  'day_before_residential_sms',
  'day_before_warranty_sms',
  'day_before_recovery_village_sms',
  'day_before_restoration_sms',
  'day_before_restoration_monitor_sms',
  'on_my_way_restoration_sms',
  'job_finished_restoration_sms',
  'job_finished_restoration_monitor_sms',
  'job_rescheduled_restoration_sms',
  'job_scheduled_email',
  'job_scheduled_warranty_email',
  'job_finished_email',
  'job_finished_warranty_email',
  'job_finished_email_urine',
  'satisfaction_checkin_email',
] as const

export type OpsTemplateKey = (typeof OPS_TEMPLATE_KEYS)[number]
export type OpsLifecycleEvent =
  | 'job_scheduled'
  | 'on_my_way'
  | 'job_finished'
  | 'job_rescheduled'

export function lifecycleEmailBcc(
  templateKey: OpsTemplateKey,
): string | undefined {
  if (
    templateKey === 'job_finished_email' ||
    templateKey === 'job_finished_email_urine'
  ) {
    return undefined
  }

  return process.env.OPS_EMAIL_BCC || undefined
}

type OpsTemplateRow = {
  template_key: OpsTemplateKey
  channel: 'sms' | 'email'
  label: string
  is_enabled: boolean
  subject_template: string | null
  body_template: string
  delay_hours: number
}

type QueueItem = {
  id: string
  template_key: OpsTemplateKey
  scheduled_for: string
  payload: Record<string, unknown>
  appointment_id: string
  customer_id: string
}

type TemplateContext = {
  first_name: string
  full_name: string
  business_name: string
  company_name: string
  appointment_date: string
  start_time: string
  end_time: string
  arrival_note: string
  service_summary: string
  address_line: string
  tech_name: string
  quoted_total: string
  work_area: string
  service_list: string
}

type TechnicianEmailProfile = {
  displayName: string
  firstName: string
  imageUrl: string | null
}

type SchedulingSmsProfile = {
  scheduling_sms_phone: string | null
  scheduling_sms_enabled: boolean | null
  scheduling_sms_consent_at: string | null
}

type AppointmentCustomer = {
  full_name: string
  first_name: string | null
  business_name: string | null
  email: string | null
  phone: string | null
  email_opt_out: boolean | null
  ops_commercial_profiles: SchedulingSmsProfile | SchedulingSmsProfile[] | null
}

type AppointmentWithRelations = {
  id: string
  customer_id: string
  service_address_id?: string | null
  on_my_way_at?: string | null
  gps_lat?: number | null
  gps_lng?: number | null
  appointment_date: string
  start_time: string
  end_time: string
  parked_at: string | null
  internal_notes: string | null
  service_concern_id?: string | null
  silent_warranty_return?: boolean
  ops_customers: AppointmentCustomer | AppointmentCustomer[] | null
  ops_service_addresses:
    | {
        street_1: string
        city: string
        state: string
        zip_code: string
        latitude?: number | null
        longitude?: number | null
        geocoded_at?: string | null
        geocode_source?: string | null
      }
    | {
        street_1: string
        city: string
        state: string
        zip_code: string
        latitude?: number | null
        longitude?: number | null
        geocoded_at?: string | null
        geocode_source?: string | null
      }[]
    | null
  ops_appointment_line_items: Array<{
    name_snapshot: string
    quantity: number
    line_total: number
    notes?: string | null
    service_catalog_items?:
      | { slug?: string | null }
      | Array<{ slug?: string | null }>
      | null
  }>
  quoted_total: number | null
  status?: string | null
  assigned_staff_user_id?: string | null
}

const TEMP_SUPPRESS_CUSTOMER_COMMS_MARKER =
  'TEMP_SUPPRESS_CUSTOMER_COMMS_EVAN_COX_RECLEAN_TEST'
const CUSTOMER_HIDDEN_LINE_ITEMS = new Set([
  'Google LSA Lead Charge',
  'Minimum Dispatch Adjustment',
])

/**
 * Which day-before text a customer gets.
 *
 * A monitor visit is not a cleaning appointment. The residential template reads
 * "Services:" followed by nothing and "Estimated total: $0.00", because monitor
 * visits carry no line items and never invoice on their own — sent to someone
 * mid-mitigation on a job that will bill for thousands, that text generates a
 * phone call. Restoration gets its own wording, and no dollar figure.
 */
export function dayBeforeTemplateKey(
  visit: LifecycleVisit,
  businessName: string | null,
): string {
  if (visit.isWarranty) return 'day_before_warranty_sms'
  if (isRestorationVisit(visit)) {
    return visit.visitType === 'monitor'
      ? 'day_before_restoration_monitor_sms'
      : 'day_before_restoration_sms'
  }
  if ((businessName || '').trim() === 'Recovery Village') {
    return 'day_before_recovery_village_sms'
  }
  return 'day_before_residential_sms'
}

const APPOINTMENT_SELECT = `
  id,
  customer_id,
  service_address_id,
  parked_at,
  on_my_way_at,
  gps_lat,
  gps_lng,
  appointment_date,
  start_time,
  end_time,
  internal_notes,
  service_concern_id,
  silent_warranty_return,
  status,
  quoted_total,
  assigned_staff_user_id,
  kind,
  visit_type,
  ops_customers!ops_appointments_customer_id_fkey (
    full_name,
    first_name,
    business_name,
    email,
    phone,
    email_opt_out,
    ops_commercial_profiles (
      scheduling_sms_phone,
      scheduling_sms_enabled,
      scheduling_sms_consent_at
    )
  ),
  ops_service_addresses (
    street_1,
    city,
    state,
    zip_code,
    latitude,
    longitude,
    geocoded_at,
    geocode_source
  ),
  ops_appointment_line_items (
    id, sort_order, created_at,
    name_snapshot,
    quantity,
    line_total,
    notes,
    service_catalog_items (slug)
  )
`

function unwrapRelation<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] || null : value
}

export function schedulingSmsRecipient(customer: AppointmentCustomer | null): {
  phone: string
  portalOptIn: boolean
} {
  if (!customer) return { phone: '', portalOptIn: false }
  const profile = unwrapRelation(customer.ops_commercial_profiles)
  if (!profile) {
    return { phone: customer.phone?.trim() || '', portalOptIn: false }
  }
  if (
    profile.scheduling_sms_enabled === true &&
    profile.scheduling_sms_consent_at &&
    profile.scheduling_sms_phone?.trim()
  ) {
    return {
      phone: profile.scheduling_sms_phone.trim(),
      portalOptIn: true,
    }
  }
  return { phone: '', portalOptIn: false }
}

export function withSchedulingSmsOptOut(
  body: string,
  portalOptIn: boolean,
): string {
  if (!portalOptIn || /reply\s+stop\b/i.test(body)) return body
  return `${body.trim()}\n\nReply STOP to unsubscribe.`
}

function toLocalDateString(dateValue: string): string {
  try {
    return new Date(`${dateValue}T12:00:00`).toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
  } catch {
    return dateValue
  }
}

function toLocalTimeString(timeValue: string): string {
  try {
    const [hours, minutes] = timeValue.slice(0, 5).split(':').map(Number)
    const date = new Date()
    date.setHours(hours, minutes, 0, 0)
    return date.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return timeValue.slice(0, 5)
  }
}

export function appointmentArrivalNote(timeValue: string): string {
  const startHour = Number(timeValue.slice(0, 2))
  return startHour >= 12
    ? "Earlier jobs can occasionally affect afternoon arrival times, but we'll let you know if anything changes."
    : "We'll let you know if anything changes."
}

function renderTemplate(
  template: string | null | undefined,
  context: TemplateContext,
): string {
  if (!template) return ''
  return template.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_, key: string) => {
      const value = context[key as keyof TemplateContext]
      return value ?? ''
    },
  )
}

const SMALL_AREA_SERVICE_NAME = 'Small Area / Walk-in Closet (up to 100 sq ft)'

function customerServiceName(name: string): string {
  if (/^Hall\s*\/\s*Bathroom\s*\/\s*Closet\b/i.test(name.trim())) {
    return SMALL_AREA_SERVICE_NAME
  }
  return name.trim()
}

function formatQuantity(quantity: number): string {
  return quantity.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export function formatCustomerServiceSummary(
  lineItems: Array<{
    name_snapshot: string
    quantity: number
    line_total: number
  }>,
): string {
  const lines = lineItems
    .filter(
      (item) =>
        item.name_snapshot?.trim() &&
        !CUSTOMER_HIDDEN_LINE_ITEMS.has(item.name_snapshot.trim()),
    )
    .map((item) => {
      const quantity = Number(item.quantity)
      const lineTotal = Number(item.line_total)
      return `- ${formatQuantity(Number.isFinite(quantity) ? quantity : 1)} × ${customerServiceName(item.name_snapshot)} — $${(Number.isFinite(lineTotal) ? lineTotal : 0).toFixed(2)}`
    })

  return lines.join('\n') || 'Service appointment'
}

const URINE_TREATMENT_LINE_ITEM = 'Urine Eliminator Treatment'

export function hasUrineTreatmentLineItem(
  lineItems: Array<{ name_snapshot: string | null }> | null | undefined,
): boolean {
  return (lineItems || []).some(
    (item) => item.name_snapshot?.trim() === URINE_TREATMENT_LINE_ITEM,
  )
}

export type LifecycleVisit = {
  kind: string | null
  visitType: string | null
  isWarranty?: boolean
}

export function isRestorationVisit(visit?: LifecycleVisit | null): boolean {
  if (!visit) return false
  return visit.kind === 'restoration' || Boolean(visit.visitType)
}

/**
 * Which messages an event sends.
 *
 * The cleaning wording is wrong on a water loss in specific, expensive ways.
 * On-my-way links a carpet cleaning explainer video. Job-finished says "hope
 * you love the clean" and asks for a Google review — on a monitor day, three
 * days into a flood, with the job not done. Rescheduled quotes an estimated
 * total of $0.00, because a restoration visit never invoices on its own.
 *
 * Restoration therefore gets its own texts, and none of the cleaning emails:
 * the care tips are about carpet dry times, and the review ask belongs at the
 * end of the whole loss rather than after every visit.
 */
export function getOpsTemplateKeysForEvent(
  event: OpsLifecycleEvent,
  lineItems?: Array<{ name_snapshot: string | null }> | null,
  visit?: LifecycleVisit | null,
): OpsTemplateKey[] {
  // An estimate is a walkthrough, not a cleaning: no "what to expect" video.
  if (visit?.kind === 'estimate' && event === 'on_my_way') {
    return ['on_my_way_estimate_sms']
  }

  if (visit?.isWarranty) {
    if (event === 'job_scheduled') {
      return ['job_scheduled_warranty_sms', 'job_scheduled_warranty_email']
    }
    if (event === 'on_my_way') return ['on_my_way_warranty_sms']
    if (event === 'job_rescheduled') {
      return ['job_rescheduled_warranty_sms', 'job_rescheduled_warranty_email']
    }
    return ['job_finished_warranty_sms', 'job_finished_warranty_email']
  }

  if (isRestorationVisit(visit)) {
    if (event === 'on_my_way') return ['on_my_way_restoration_sms']
    if (event === 'job_rescheduled') return ['job_rescheduled_restoration_sms']
    if (event === 'job_finished') {
      return visit?.visitType === 'monitor'
        ? ['job_finished_restoration_monitor_sms']
        : ['job_finished_restoration_sms']
    }
    // Nothing on scheduling. Charles places monitor visits around other work
    // and asked to keep start-of-job messaging for later; the day-before text
    // covers the customer either way.
    return []
  }

  if (event === 'job_scheduled') {
    return ['job_scheduled_sms', 'job_scheduled_email']
  }
  if (event === 'on_my_way') {
    return ['on_my_way_sms']
  }
  if (event === 'job_rescheduled') {
    return ['job_rescheduled_sms', 'job_rescheduled_email']
  }
  return [
    hasUrineTreatmentLineItem(lineItems)
      ? 'job_finished_email_urine'
      : 'job_finished_email',
    'satisfaction_checkin_email',
  ]
}

async function getTemplatesForEvent(
  supabase: ReturnType<typeof createAdminClient>,
  event: OpsLifecycleEvent,
  lineItems?: Array<{ name_snapshot: string | null }> | null,
  visit?: LifecycleVisit | null,
): Promise<OpsTemplateRow[]> {
  const keys = getOpsTemplateKeysForEvent(event, lineItems, visit)
  if (keys.length === 0) return []

  // The urine variant REPLACES job_finished_email in the key list, so if that
  // template is disabled the customer would get no completion email at all.
  // Ask for the standard one as a fallback and drop it only when the urine
  // template actually came back enabled.
  const usesUrineVariant = keys.includes('job_finished_email_urine')
  const queryKeys: OpsTemplateKey[] = usesUrineVariant
    ? [...keys, 'job_finished_email']
    : keys

  const { data, error } = await supabase
    .from('ops_communication_templates')
    .select('*')
    .in('template_key', queryKeys)
    .eq('is_enabled', true)

  if (error) {
    console.error('[ops/communications] Failed to load templates:', error)
    return []
  }

  const rows = (data || []) as OpsTemplateRow[]
  if (!usesUrineVariant) return rows

  const urineEnabled = rows.some(
    (row) => row.template_key === 'job_finished_email_urine',
  )
  return urineEnabled
    ? rows.filter((row) => row.template_key !== 'job_finished_email')
    : rows
}

/**
 * Line items to test for the urine treatment. The tech usually adds it at job
 * close, which writes to the INVOICE — the appointment's own line items still
 * show only what was booked. Colette Garcia's 2026-08-04 job was exactly this:
 * urine on the invoice, nothing on the appointment. Check both.
 */
async function loadUrineDetectionItems(
  supabase: ReturnType<typeof createAdminClient>,
  appointment: AppointmentWithRelations,
): Promise<Array<{ name_snapshot: string | null }>> {
  const appointmentItems = appointment.ops_appointment_line_items || []
  if (hasUrineTreatmentLineItem(appointmentItems)) return appointmentItems

  const { data: invoices } = await supabase
    .from('ops_invoices')
    .select('id')
    .eq('appointment_id', appointment.id)

  const invoiceIds = (invoices || []).map((invoice) => invoice.id)
  if (invoiceIds.length === 0) return appointmentItems

  const { data: invoiceItems } = await supabase
    .from('ops_invoice_line_items')
    .select('description')
    .in('invoice_id', invoiceIds)

  return [
    ...appointmentItems,
    ...(invoiceItems || []).map((item) => ({
      name_snapshot: item.description as string | null,
    })),
  ]
}

async function resolveTechFirstName(
  supabase: ReturnType<typeof createAdminClient>,
  staffUserId: string | null,
): Promise<string> {
  const profile = await resolveTechnicianEmailProfile(supabase, staffUserId)
  return profile.firstName
}

async function resolveTechnicianEmailProfile(
  supabase: ReturnType<typeof createAdminClient>,
  staffUserId: string | null,
): Promise<TechnicianEmailProfile> {
  if (staffUserId) {
    const { data } = await supabase
      .from('staff_users')
      .select('display_name, profile_image_url')
      .or(`id.eq.${staffUserId},user_id.eq.${staffUserId}`)
      .maybeSingle()

    const displayName = data?.display_name || 'Your technician'
    return {
      displayName,
      firstName: displayName.split(' ').filter(Boolean)[0] || displayName,
      imageUrl: data?.profile_image_url || null,
    }
  }

  const { data } = await supabase
    .from('staff_users')
    .select('display_name, profile_image_url')
    .eq('display_name', 'Charles')
    .maybeSingle()
  const displayName = data?.display_name || 'Charles'
  return {
    displayName,
    firstName: displayName.split(' ').filter(Boolean)[0] || displayName,
    imageUrl: data?.profile_image_url || null,
  }
}

async function getAppointmentContext(
  supabase: ReturnType<typeof createAdminClient>,
  appointmentId: string,
): Promise<{
  appointment: AppointmentWithRelations | null
  context: TemplateContext | null
  technician: TechnicianEmailProfile | null
}> {
  const { data, error } = await supabase
    .from('ops_appointments')
    .select(APPOINTMENT_SELECT)
    .eq('id', appointmentId)
    .single()

  if (error) {
    console.error(
      '[ops/communications] Failed to load appointment context:',
      error,
    )
    return { appointment: null, context: null, technician: null }
  }

  const appointment = data as AppointmentWithRelations
  appointment.ops_appointment_line_items = sortLineItems(
    appointment.ops_appointment_line_items || [],
  )
  const customer = unwrapRelation(appointment.ops_customers)
  const address = unwrapRelation(appointment.ops_service_addresses)
  const firstName =
    customer?.first_name ||
    customer?.full_name?.split(' ').filter(Boolean)[0] ||
    'there'
  const customerVisibleLineItems = appointment.ops_appointment_line_items
    ?.filter(
      (item) =>
        item.name_snapshot?.trim() &&
        !CUSTOMER_HIDDEN_LINE_ITEMS.has(item.name_snapshot.trim()),
    )
    .map((item) => customerServiceName(item.name_snapshot))
  const technician = await resolveTechnicianEmailProfile(
    supabase,
    appointment.assigned_staff_user_id ?? null,
  )
  const context: TemplateContext = {
    first_name: firstName,
    full_name: customer?.full_name || '',
    business_name: customer?.business_name || '',
    company_name: 'Sasquatch Carpet Cleaning',
    appointment_date: toLocalDateString(appointment.appointment_date),
    start_time: toLocalTimeString(String(appointment.start_time)),
    end_time: toLocalTimeString(String(appointment.end_time)),
    arrival_note: appointmentArrivalNote(String(appointment.start_time)),
    service_summary: formatCustomerServiceSummary(
      appointment.ops_appointment_line_items || [],
    ),
    address_line: address
      ? `${address.street_1}, ${address.city}, ${address.state} ${address.zip_code}`
      : '',
    tech_name: technician.firstName,
    quoted_total: Number(appointment.quoted_total || 0).toFixed(2),
    work_area:
      appointment.internal_notes?.trim() ||
      appointment.ops_appointment_line_items
        ?.map((item) => item.notes?.trim())
        .filter(Boolean)
        .join('; ') ||
      customerVisibleLineItems?.join(', ') ||
      'Scheduled service area',
    service_list:
      customerVisibleLineItems?.map((name) => `- ${name}`).join('\n') ||
      'Warranty follow-up',
  }

  return { appointment, context, technician }
}

async function queueFollowupEmail(params: {
  supabase: ReturnType<typeof createAdminClient>
  templateKey: OpsTemplateKey
  appointmentId: string
  customerId: string
  delayHours: number
  payload: Record<string, unknown>
}) {
  const scheduledFor = new Date(Date.now() + params.delayHours * 60 * 60 * 1000)

  const { error } = await params.supabase
    .from('ops_communication_queue')
    .insert({
      template_key: params.templateKey,
      appointment_id: params.appointmentId,
      customer_id: params.customerId,
      scheduled_for: scheduledFor.toISOString(),
      status: 'pending',
      payload: params.payload,
    })

  if (error) {
    console.error(
      '[ops/communications] Failed to queue follow-up email:',
      error,
    )
  }
}

export type LifecycleNotificationSent = {
  template_key: string
  channel: 'sms' | 'email'
  body: string
  /** false when the body is a preview (e.g. template disabled or SMS not sent) */
  actually_sent?: boolean
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Escapes HTML and wraps bare URLs in anchor tags.
 */
function linkifyAndEscape(str: string): string {
  return str
    .split(/(https?:\/\/[^\s]+)/)
    .map((part, i) => {
      if (i % 2 === 1) {
        const safeUrl = part.replace(/"/g, '%22')
        return `<a href="${safeUrl}" style="color:#2d6a4f;font-weight:600;text-decoration:underline;">${escapeHtml(part)}</a>`
      }
      return escapeHtml(part)
    })
    .join('')
}

/**
 * Converts a single block of plain text into HTML.
 * Lines starting with "- " are rendered as a <ul>/<li> list.
 * Bare URLs become clickable links.
 */
function buildBlockHtml(block: string): string {
  const lines = block
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return ''

  const hasBullets = lines.some((l) => l.startsWith('- '))
  if (!hasBullets) {
    return `<p style="margin:0 0 16px 0;line-height:1.6;">${lines.map(linkifyAndEscape).join('<br>')}</p>`
  }

  let html = ''
  let bulletBuffer: string[] = []

  const flushBullets = () => {
    if (bulletBuffer.length === 0) return
    const items = bulletBuffer
      .map(
        (b) =>
          `<li style="margin-bottom:5px;line-height:1.5;">${linkifyAndEscape(b)}</li>`,
      )
      .join('')
    html += `<ul style="margin:0 0 12px 0;padding-left:22px;">${items}</ul>`
    bulletBuffer = []
  }

  for (const line of lines) {
    if (line.startsWith('- ')) {
      bulletBuffer.push(line.slice(2))
    } else {
      flushBullets()
      html += `<p style="margin:0 0 10px 0;line-height:1.6;">${linkifyAndEscape(line)}</p>`
    }
  }
  flushBullets()

  return html
}

function buildTechnicianCardHtml(
  templateKey: string,
  technician?: TechnicianEmailProfile | null,
): string {
  if (
    !['job_scheduled_email', 'job_scheduled_warranty_email'].includes(
      templateKey,
    ) ||
    !technician
  )
    return ''

  const initials = technician.displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
  const photoHtml = technician.imageUrl
    ? `<img
                          src="${escapeHtml(technician.imageUrl)}"
                          alt="${escapeHtml(technician.displayName)}"
                          width="64"
                          height="64"
                          style="display:block;width:64px;height:64px;border-radius:50%;object-fit:cover;border:2px solid #2d6a4f;"
                        />`
    : `<div
                          style="display:block;width:64px;height:64px;border-radius:50%;border:2px solid #2d6a4f;background:#2d6a4f;color:#ffffff;font-size:22px;font-weight:700;line-height:64px;text-align:center;"
                        >${escapeHtml(initials || technician.firstName[0] || 'S')}</div>`

  return `
            <table width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 24px 0;border:1px solid #d8e8df;border-radius:12px;background:#f4fbf7;">
              <tr>
                <td style="padding:16px;">
                  <table cellpadding="0" cellspacing="0" style="width:100%;">
                    <tr>
                      <td width="76" style="width:76px;vertical-align:middle;">
                        ${photoHtml}
                      </td>
                      <td style="vertical-align:middle;color:#173f2c;">
                        <p style="margin:0 0 4px 0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#2d6a4f;">Your technician</p>
                        <p style="margin:0;font-size:18px;font-weight:700;color:#173f2c;">${escapeHtml(technician.displayName)}</p>
                        <p style="margin:4px 0 0 0;font-size:14px;line-height:1.4;color:#46685a;">${escapeHtml(technician.firstName)} will be the Sasquatch team member arriving for your appointment.</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>`
}

function technicianProfileFromPayload(
  value: unknown,
): TechnicianEmailProfile | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const displayName =
    typeof record.displayName === 'string' ? record.displayName.trim() : ''
  const firstName =
    typeof record.firstName === 'string' ? record.firstName.trim() : ''
  const imageUrl =
    typeof record.imageUrl === 'string' ? record.imageUrl.trim() : ''

  if (!displayName || !firstName) return null
  return {
    displayName,
    firstName,
    imageUrl: imageUrl || null,
  }
}

/**
 * Converts plain-text template output into a clean, branded HTML email.
 * Handles real newlines (\n) and literal "\n" sequences both safely.
 * Bullet point lines ("- …") are rendered as proper lists; URLs become links.
 *
 * Exported so the admin email preview API can render a stored body_text.
 */
export function buildEmailHtml(
  body: string,
  templateKey: string,
  options?: {
    technician?: TechnicianEmailProfile | null
    /**
     * Optional call-to-action button under the body — used by the quote email
     * so "Accept this estimate" is a real button rather than a bare signed-token
     * URL, which is long enough to look like a phishing link.
     */
    cta?: { label: string; url: string } | null
    /** Optional second action for owner alerts that have two valid next steps. */
    secondaryCta?: { label: string; url: string } | null
    /** Optional secondary instructions rendered below the action buttons. */
    afterCtaBody?: string | null
  },
): string {
  // Normalize literal \n sequences (stored in some templates) to real newlines
  const normalized = body.replace(/\\n/g, '\n')

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(buildBlockHtml)
    .join('')
  const afterCtaParagraphs = options?.afterCtaBody
    ? options.afterCtaBody
        .replace(/\\n/g, '\n')
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map(buildBlockHtml)
        .join('')
    : ''

  const accentColor = '#2d6a4f'
  const technicianCard = buildTechnicianCardHtml(
    templateKey,
    options?.technician,
  )

  // Table-wrapped and inline-styled: Outlook ignores display/padding on a bare
  // anchor, which would collapse the button down to plain underlined text.
  const actions = [
    options?.cta
      ? { ...options.cta, background: accentColor, color: '#ffffff' }
      : null,
    options?.secondaryCta
      ? {
          ...options.secondaryCta,
          background: '#0f172a',
          color: '#ffffff',
        }
      : null,
  ].filter(
    (
      action,
    ): action is {
      label: string
      url: string
      background: string
      color: string
    } => action !== null,
  )
  const ctaBlock = actions.length
    ? `<table cellpadding="0" cellspacing="0" style="margin:8px 0 24px 0;">${actions
        .map(
          (
            action,
          ) => `<tr><td style="padding:0 0 10px 0;"><table cellpadding="0" cellspacing="0"><tr><td style="background:${action.background};border-radius:6px;">
              <a href="${action.url.replace(/"/g, '%22')}" style="display:inline-block;padding:14px 28px;color:${action.color};font-size:16px;font-weight:700;text-decoration:none;">${escapeHtml(action.label)}</a>
            </td></tr></table></td></tr>`,
        )
        .join('')}</table>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:24px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">

        <!-- Header -->
        <tr>
          <td style="background:${accentColor};padding:24px 32px;text-align:center;">
            <img
              src="https://sightings.sasquatchcarpet.com/sasquatch-logo.png"
              alt="Sasquatch Carpet Cleaning"
              width="160"
              style="display:block;margin:0 auto;max-width:160px;height:auto;"
            />
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:32px;color:#333333;font-size:15px;">
            ${technicianCard}
            ${paragraphs}
            ${ctaBlock}
            ${afterCtaParagraphs}
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background:#f9f9f9;padding:20px 32px;border-top:1px solid #eeeeee;text-align:center;color:#888888;font-size:12px;">
            <p style="margin:0 0 6px 0;">
              Questions or changes? <strong>Text us at (719) 249-8791</strong> and we'll help.
            </p>
            <p style="margin:0;">Sasquatch Carpet Cleaning · Colorado Springs, CO</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`
}

/** Rendered On My Way SMS from DB template (even if `is_enabled` is false). */
export async function getOnMyWaySmsRenderedBody(
  appointmentId: string,
): Promise<string | null> {
  const supabase = createAdminClient()
  const { appointment, context } = await getAppointmentContext(
    supabase,
    appointmentId,
  )
  if (!appointment || !context) return null

  const templateKey = getOpsTemplateKeysForEvent(
    'on_my_way',
    appointment.ops_appointment_line_items,
    {
      kind: (appointment as { kind?: string | null }).kind ?? null,
      visitType:
        (appointment as { visit_type?: string | null }).visit_type ?? null,
      isWarranty: isWarrantyAppointment(appointment),
    },
  )[0]
  if (!templateKey) return null

  const { data: template } = await supabase
    .from('ops_communication_templates')
    .select('body_template')
    .eq('template_key', templateKey)
    .maybeSingle()

  if (!template?.body_template) return null

  return renderTemplate(template.body_template, context)
}

/** Render the normal scheduled email only while its original booking and recipient still match. */
export async function preparePhoneBookingEmail(
  supabase: ReturnType<typeof createAdminClient>,
  appointmentId: string,
  intent: { date: string; time: string; total: number; to: string },
) {
  const { appointment, context, technician } = await getAppointmentContext(
    supabase,
    appointmentId,
  )
  if (!appointment || !context)
    throw new Error('Booking email context is unavailable')
  const customer = unwrapRelation(appointment.ops_customers)
  if (
    !['booked', 'confirmed'].includes(appointment.status ?? '') ||
    appointment.parked_at ||
    appointment.appointment_date !== intent.date ||
    appointment.start_time.slice(0, 5) !== intent.time.slice(0, 5) ||
    Number(appointment.quoted_total) !== intent.total ||
    customer?.email?.trim().toLowerCase() !== intent.to ||
    !isDeliverableCustomerEmail(intent.to) ||
    customer.email_opt_out ||
    appointment.silent_warranty_return ||
    appointment.internal_notes?.includes(TEMP_SUPPRESS_CUSTOMER_COMMS_MARKER) ||
    (customer.phone &&
      (await isBlacklisted(customer.phone, { throwOnError: true })))
  )
    return null
  const template = await supabase
    .from('ops_communication_templates')
    .select('is_enabled,subject_template,body_template')
    .eq('template_key', 'job_scheduled_email')
    .single()
  if (template.error) throw template.error
  if (!template.data.is_enabled) return null
  const body = renderTemplate(template.data.body_template, context)
  return {
    body,
    message: {
      from:
        process.env.OPS_EMAIL_FROM ||
        'Sasquatch Carpet Cleaning <onboarding@resend.dev>',
      to: intent.to,
      bcc: lifecycleEmailBcc('job_scheduled_email'),
      subject:
        renderTemplate(template.data.subject_template || '', context) ||
        'Update from Sasquatch Carpet Cleaning',
      html: buildEmailHtml(body, 'job_scheduled_email', { technician }),
    },
  }
}

export async function sendOpsLifecycleCommunications(params: {
  event: OpsLifecycleEvent
  appointmentId: string
  bookingEmailQueued?: boolean
}): Promise<{ sent: LifecycleNotificationSent[] }> {
  const sent: LifecycleNotificationSent[] = []
  const supabase = createAdminClient()
  const { appointment, context, technician } = await getAppointmentContext(
    supabase,
    params.appointmentId,
  )
  if (!appointment || !context) return { sent: [] }
  if (
    appointment.silent_warranty_return ||
    appointment.internal_notes?.includes(TEMP_SUPPRESS_CUSTOMER_COMMS_MARKER)
  ) {
    return { sent: [] }
  }

  const templates = await getTemplatesForEvent(
    supabase,
    params.event,
    params.event === 'job_finished'
      ? await loadUrineDetectionItems(supabase, appointment)
      : appointment.ops_appointment_line_items,
    {
      kind: (appointment as { kind?: string | null }).kind ?? null,
      visitType:
        (appointment as { visit_type?: string | null }).visit_type ?? null,
      isWarranty: isWarrantyAppointment(appointment),
    },
  )
  if (templates.length === 0) return { sent: [] }

  const customer = unwrapRelation(appointment.ops_customers)
  const smsRecipient = schedulingSmsRecipient(customer)
  const customerPhone = smsRecipient.phone
  const customerEmail = isDeliverableCustomerEmail(customer?.email)
    ? customer.email
    : ''
  const customerEmailOptOut = customer?.email_opt_out ?? false
  const customerBlacklisted = customerPhone
    ? await isBlacklisted(customerPhone)
    : false

  if (customerBlacklisted) {
    return { sent: [] }
  }

  const resendApiKey = process.env.RESEND_API_KEY
  const resend = resendApiKey ? new Resend(resendApiKey) : null
  const twilioFrom = process.env.TWILIO_PHONE_NUMBER
  const fromEmail =
    process.env.OPS_EMAIL_FROM ||
    'Sasquatch Carpet Cleaning <onboarding@resend.dev>'

  for (const template of templates) {
    if (
      params.bookingEmailQueued &&
      template.template_key === 'job_scheduled_email'
    )
      continue
    const body = renderTemplate(template.body_template, context)
    const subject = renderTemplate(template.subject_template || '', context)

    if (
      template.template_key === 'satisfaction_checkin_email' &&
      template.delay_hours > 0
    ) {
      if (customerEmailOptOut) continue
      await queueFollowupEmail({
        supabase,
        templateKey: template.template_key,
        appointmentId: appointment.id,
        customerId: appointment.customer_id,
        delayHours: template.delay_hours,
        payload: {
          subject,
          body,
          to: customerEmail,
          technician,
        },
      })
      continue
    }

    if (template.channel === 'sms') {
      if (!customerPhone) continue
      let smsBody = body
      if (
        params.event === 'on_my_way' &&
        template.template_key === 'on_my_way_sms'
      ) {
        try {
          const url = await createCustomerArrivalUrl(
            supabase,
            appointment,
            unwrapRelation(appointment.ops_service_addresses),
          )
          if (url) smsBody += `\nTrack your arrival: ${url}`
        } catch {
          console.error(
            '[ops/communications] Could not create a customer arrival link',
          )
        }
      }
      const outboundBody = withSchedulingSmsOptOut(
        smsBody,
        smsRecipient.portalOptIn,
      )
      // Estimate quick actions must not claim success when Twilio rejects a text.
      const sendSms =
        template.template_key === 'on_my_way_estimate_sms'
          ? sendCustomerSMSWithResult
          : sendCustomerSMS
      await sendSms(
        customerPhone,
        outboundBody,
        undefined,
        `ops_${template.template_key}`,
        twilioFrom,
      )
      sent.push({
        template_key: template.template_key,
        channel: 'sms',
        body: outboundBody,
        actually_sent: true,
      })
      continue
    }

    if (!resend || !customerEmail || customerEmailOptOut) continue
    const bcc = lifecycleEmailBcc(template.template_key)
    try {
      const emailResult = await resend.emails.send({
        from: fromEmail,
        to: customerEmail,
        bcc,
        subject: subject || 'Update from Sasquatch Carpet Cleaning',
        html: buildEmailHtml(body, template.template_key, { technician }),
      })
      if (emailResult.error || !emailResult.data?.id)
        throw new Error(
          emailResult.error?.message ||
            'Email provider returned no delivery ID',
        )
      sent.push({
        template_key: template.template_key,
        channel: 'email',
        body,
      })
      await supabase.from('ops_email_log').insert({
        appointment_id: appointment.id,
        customer_id: appointment.customer_id,
        template_key: template.template_key,
        to_email: customerEmail,
        subject: subject || 'Update from Sasquatch Carpet Cleaning',
        resend_id: emailResult.data?.id || null,
        status: 'sent',
        body_text: body,
      })
    } catch (error) {
      console.error('[ops/communications] Failed to send email:', error)
      await supabase.from('ops_email_log').insert({
        appointment_id: appointment.id,
        customer_id: appointment.customer_id,
        template_key: template.template_key,
        to_email: customerEmail,
        subject: subject || 'Update from Sasquatch Carpet Cleaning',
        status: 'failed',
        error_message: error instanceof Error ? error.message : 'Unknown error',
        body_text: body,
      })
    }
  }

  return { sent }
}

export async function getOpsCommunicationQueueStats() {
  const supabase = createAdminClient()
  const nowIso = new Date().toISOString()
  const oneDayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

  const [
    pendingCountResult,
    dueCountResult,
    failedCountResult,
    sentLast24hCountResult,
  ] = await Promise.all([
    supabase
      .from('ops_communication_queue')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase
      .from('ops_communication_queue')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending')
      .lte('scheduled_for', nowIso),
    supabase
      .from('ops_communication_queue')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'failed'),
    supabase
      .from('ops_communication_queue')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'sent')
      .gte('sent_at', oneDayAgoIso),
  ])

  return {
    pending: pendingCountResult.count || 0,
    due_now: dueCountResult.count || 0,
    failed: failedCountResult.count || 0,
    sent_last_24h: sentLast24hCountResult.count || 0,
  }
}

export async function processOpsCommunicationQueue(params?: {
  limit?: number
}) {
  const supabase = createAdminClient()
  const nowIso = new Date().toISOString()
  const limit = Math.max(1, Math.min(params?.limit || 50, 200))

  const { data: dueItemsRaw, error: dueError } = await supabase
    .from('ops_communication_queue')
    .select(
      'id, template_key, scheduled_for, payload, appointment_id, customer_id',
    )
    .eq('status', 'pending')
    .not('payload', 'cs', JSON.stringify({ origin: 'phone_booking' }))
    .lte('scheduled_for', nowIso)
    .order('scheduled_for', { ascending: true })
    .limit(limit)

  if (dueError) {
    throw new Error(`Failed to load queue: ${dueError.message}`)
  }

  const dueItems = (dueItemsRaw || []) as QueueItem[]
  if (dueItems.length === 0) {
    return { processed: 0, sent: 0, failed: 0, errors: [] as string[] }
  }

  const templateKeys = [...new Set(dueItems.map((item) => item.template_key))]
  const { data: templatesRaw, error: templatesError } = await supabase
    .from('ops_communication_templates')
    .select('template_key, channel')
    .in('template_key', templateKeys)

  if (templatesError) {
    throw new Error(`Failed to load templates: ${templatesError.message}`)
  }

  const templateChannelByKey = new Map(
    (templatesRaw || []).map((row) => [row.template_key, row.channel]),
  )

  const customerIds = [...new Set(dueItems.map((item) => item.customer_id))]
  const { data: customersRaw, error: customersError } = await supabase
    .from('ops_customers')
    .select('id, phone, email_opt_out')
    .in('id', customerIds)

  if (customersError) {
    throw new Error(
      `Failed to load queued customers: ${customersError.message}`,
    )
  }

  const customerById = new Map(
    (customersRaw || []).map((row) => [
      row.id,
      {
        phone: String(row.phone || ''),
        emailOptOut: row.email_opt_out === true,
      },
    ]),
  )
  const queuedPhones = [
    ...new Set(
      (customersRaw || [])
        .map((row) => normalizePhone(String(row.phone || '')))
        .filter((phone) => phone.length === 10),
    ),
  ]
  const { data: blacklistRaw, error: blacklistError } =
    queuedPhones.length > 0
      ? await supabase
          .from('blacklist')
          .select('phone')
          .in('phone', queuedPhones)
      : { data: [], error: null }

  if (blacklistError) {
    throw new Error(`Failed to load blacklist: ${blacklistError.message}`)
  }

  const blacklistedPhones = new Set(
    (blacklistRaw || []).map((row) => normalizePhone(String(row.phone || ''))),
  )

  const resendApiKey = process.env.RESEND_API_KEY
  const resend = resendApiKey ? new Resend(resendApiKey) : null
  const fromEmail =
    process.env.OPS_EMAIL_FROM ||
    'Sasquatch Carpet Cleaning <onboarding@resend.dev>'
  const twilioFrom = process.env.TWILIO_PHONE_NUMBER

  const results = {
    processed: dueItems.length,
    sent: 0,
    failed: 0,
    errors: [] as string[],
  }

  for (const item of dueItems) {
    const channel = templateChannelByKey.get(item.template_key)
    const payload = item.payload || {}
    const body = String(payload.body || '').trim()
    const customer = customerById.get(item.customer_id)
    const normalizedPhone = normalizePhone(customer?.phone || '')
    const isQueuedCustomerBlacklisted =
      normalizedPhone.length === 10 && blacklistedPhones.has(normalizedPhone)

    try {
      if (!channel) {
        throw new Error(`No template channel found for ${item.template_key}`)
      }
      if (!body) {
        throw new Error('Missing message body')
      }

      if (channel === 'email') {
        if (customer?.emailOptOut) {
          throw new Error('Suppressed: customer has email opt-out enabled')
        }
        if (isQueuedCustomerBlacklisted) {
          throw new Error('Suppressed: customer is blacklisted')
        }
        const to = String(payload.to || '').trim()
        const subject = String(
          payload.subject || 'Update from Sasquatch Carpet Cleaning',
        ).trim()
        if (!resend) {
          throw new Error('RESEND_API_KEY not configured')
        }
        if (!to) {
          throw new Error('Missing recipient email')
        }
        const bcc = process.env.OPS_EMAIL_BCC || undefined
        const technician = technicianProfileFromPayload(payload.technician)
        const emailResult = await resend.emails.send({
          from: fromEmail,
          to,
          bcc,
          subject,
          html: buildEmailHtml(body, item.template_key as OpsTemplateKey, {
            technician,
          }),
        })
        await supabase.from('ops_email_log').insert({
          appointment_id: item.appointment_id,
          customer_id: item.customer_id,
          template_key: item.template_key,
          to_email: to,
          subject,
          resend_id: emailResult.data?.id || null,
          status: 'sent',
          body_text: body,
        })
      } else {
        if (isQueuedCustomerBlacklisted) {
          throw new Error('Suppressed: customer is blacklisted')
        }
        const toPhone = String(payload.to_phone || '').trim()
        if (!toPhone) {
          throw new Error('Missing recipient phone')
        }
        await sendCustomerSMS(
          toPhone,
          body,
          undefined,
          `ops_queue_${item.template_key}`,
          twilioFrom,
        )
      }

      const { error: sentUpdateError } = await supabase
        .from('ops_communication_queue')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          error_message: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', item.id)

      if (sentUpdateError) {
        throw new Error(`Sent update failed: ${sentUpdateError.message}`)
      }

      results.sent++
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown queue send error'
      results.failed++
      results.errors.push(`${item.id}: ${message}`)

      const ch = templateChannelByKey.get(item.template_key)
      if (ch === 'email') {
        const payload = item.payload || {}
        const bodyText = String(payload.body || '').trim()
        const toEmail = String(payload.to || '').trim()
        const subj = String(
          payload.subject || 'Update from Sasquatch Carpet Cleaning',
        ).trim()
        await supabase.from('ops_email_log').insert({
          appointment_id: item.appointment_id,
          customer_id: item.customer_id,
          template_key: item.template_key,
          to_email: toEmail || 'unknown',
          subject: subj,
          status: 'failed',
          error_message: message,
          body_text: bodyText || null,
        })
      }

      await supabase
        .from('ops_communication_queue')
        .update({
          status: 'failed',
          error_message: message,
          updated_at: new Date().toISOString(),
        })
        .eq('id', item.id)
    }
  }

  return results
}

export async function sendDayBeforeReminderSms(params?: {
  targetHourMountain?: number
  bypassHourCheck?: boolean
}) {
  const supabase = createAdminClient()
  const now = new Date()
  const nowMountain = new Date(
    now.toLocaleString('en-US', { timeZone: 'America/Denver' }),
  )
  const targetHour = Math.max(0, Math.min(23, params?.targetHourMountain ?? 9))
  if (!params?.bypassHourCheck && nowMountain.getHours() !== targetHour) {
    return {
      sent: 0,
      skipped_outside_hour: true,
      target_hour_mt: targetHour,
      now_hour_mt: nowMountain.getHours(),
      checked: 0,
    }
  }

  const tomorrow = new Date(nowMountain)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowDate = tomorrow.toLocaleDateString('en-CA')

  const { data: appointmentsRaw, error: appointmentsError } = await supabase
    .from('ops_appointments')
    .select(APPOINTMENT_SELECT)
    .eq('appointment_date', tomorrowDate)
    .not('status', 'in', '(cancelled,completed)')

  if (appointmentsError) {
    throw new Error(
      `[day-before-reminders] Failed to load appointments: ${appointmentsError.message}`,
    )
  }

  const appointments = (appointmentsRaw || []) as AppointmentWithRelations[]
  if (appointments.length === 0) {
    return {
      sent: 0,
      checked: 0,
      message: `No appointments for ${tomorrowDate}`,
    }
  }

  const { data: templatesRaw, error: templatesError } = await supabase
    .from('ops_communication_templates')
    .select('template_key, body_template, is_enabled')
    .in('template_key', [
      'day_before_residential_sms',
      'day_before_warranty_sms',
      'day_before_recovery_village_sms',
      'day_before_restoration_sms',
      'day_before_restoration_monitor_sms',
    ])

  if (templatesError) {
    throw new Error(
      `[day-before-reminders] Failed to load templates: ${templatesError.message}`,
    )
  }

  const templateByKey = new Map(
    (templatesRaw || []).map((row) => [row.template_key, row]),
  )
  const twilioFrom = process.env.TWILIO_PHONE_NUMBER

  let sent = 0
  let skippedNoPhone = 0
  let skippedDuplicate = 0
  let skippedTemplateDisabled = 0

  for (const appointment of appointments) {
    if (
      appointment.silent_warranty_return ||
      appointment.internal_notes?.includes(TEMP_SUPPRESS_CUSTOMER_COMMS_MARKER)
    ) {
      continue
    }

    const customer = unwrapRelation(appointment.ops_customers)
    const smsRecipient = schedulingSmsRecipient(customer)
    const customerPhone = smsRecipient.phone
    if (!customerPhone) {
      skippedNoPhone++
      continue
    }

    const templateKey = dayBeforeTemplateKey(
      {
        kind: (appointment as { kind?: string | null }).kind ?? null,
        visitType:
          (appointment as { visit_type?: string | null }).visit_type ?? null,
        isWarranty: isWarrantyAppointment(appointment),
      },
      customer?.business_name ?? null,
    )
    const template = templateByKey.get(templateKey)
    if (!template?.is_enabled || !template.body_template?.trim()) {
      skippedTemplateDisabled++
      continue
    }

    const { context } = await getAppointmentContext(supabase, appointment.id)
    if (!context) continue
    const body = withSchedulingSmsOptOut(
      renderTemplate(template.body_template, context),
      smsRecipient.portalOptIn,
    )
    if (!body.trim()) continue

    const dedupeKey = `day_before_sms_${appointment.id}_${tomorrowDate}`
    const { data: existingReminder } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', dedupeKey)
      .maybeSingle()
    if (existingReminder) {
      skippedDuplicate++
      continue
    }

    await sendCustomerSMS(
      customerPhone,
      body,
      undefined,
      `ops_${templateKey}`,
      twilioFrom,
    )

    await supabase.from('system_settings').upsert({
      key: dedupeKey,
      value: JSON.stringify({
        sent_at: new Date().toISOString(),
        template_key: templateKey,
      }),
      updated_at: new Date().toISOString(),
    })

    sent++
  }

  return {
    sent,
    checked: appointments.length,
    skipped_no_phone: skippedNoPhone,
    skipped_duplicate: skippedDuplicate,
    skipped_template_disabled: skippedTemplateDisabled,
    target_date: tomorrowDate,
  }
}
