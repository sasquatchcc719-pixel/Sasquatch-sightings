import { createHash } from 'node:crypto'
import type { createAdminClient } from '@/supabase/server'
import { mountainDateKey } from './calendar-dates'
import {
  indexHousecallSmsOptIns,
  smsOptInMethods,
  type CustomerSmsStatus,
  type ManualSmsStatusChange,
} from './customer-sms-status'
import { readGapRows } from './gap-read'
import { normalizeFillPhone } from './tomorrow-fill-rules'

type Db = ReturnType<typeof createAdminClient>
type Row = Record<string, unknown>

export const SMS_OPT_IN_REPLY =
  'I agree to receive recurring promotional texts from Sasquatch Carpet Cleaning. Message frequency varies. Msg & data rates may apply. Reply STOP to cancel or HELP for help.'

export const smsOptInSidPattern = /^SM[0-9a-f]{32}$/i
export const SMS_OPT_IN_BATCH_SIZE = 100

function string(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function messageSid(row: Row) {
  const metadata = row.metadata as Row | null
  return string(metadata?.twilio_sid)
}

function evidenceReference(sid: string, customerId: string) {
  return `twilio-sms:${sid}#customer=${customerId}`
}

export type CustomerSmsOptIn = {
  sid: string
  customerId: string
  name: string
  phone: string
  receivedAt: string
}

type SmsConsentHistory = {
  consentStates: Row[]
  consentEvents: Row[]
  blacklist: Row[]
  contactHistory: Row[]
  housecallOptIns?: Row[]
}

function smsConsentProtection({
  consentStates,
  consentEvents,
  blacklist,
  contactHistory,
}: SmsConsentHistory) {
  const blockedPhones = new Set<string>()
  const blockedCustomers = new Set<string>()
  const suppress = (phone: unknown, customerId?: unknown) => {
    const normalized = normalizeFillPhone(string(phone))
    if (normalized) blockedPhones.add(normalized)
    if (typeof customerId === 'string' && customerId)
      blockedCustomers.add(customerId)
  }

  for (const row of blacklist) suppress(row.phone)
  for (const row of contactHistory) {
    if (row.do_not_contact === true) suppress(row.phone, row.ops_customer_id)
  }
  for (const row of consentStates) {
    if (row.status === 'opted_out' || row.opted_out_at)
      suppress(row.phone_normalized, row.customer_id)
  }
  const savedEvidence = new Set<string>()
  for (const row of consentEvents) {
    if (row.action === 'opted_out') suppress(row.phone, row.customer_id)
    if (row.action === 'owner_attested_existing_permission')
      savedEvidence.add(string(row.evidence_ref))
  }

  return { blockedPhones, blockedCustomers, savedEvidence }
}

async function readSmsConsentHistory(db: Db): Promise<SmsConsentHistory> {
  const [consentStates, consentEvents, blacklist, contactHistory] =
    await Promise.all(
      [
        'sms_marketing_consents',
        'ops_sms_consent_events',
        'blacklist',
        'hcp_customer_history',
      ].map((table) => readGapRows(db, table)),
    )
  return { consentStates, consentEvents, blacklist, contactHistory }
}

export function findCustomerSmsOptIns({
  businessPhone,
  messages,
  inboundReceipts,
  customers,
  consentStates,
  consentEvents,
  blacklist,
  contactHistory,
}: {
  businessPhone: string
  messages: Row[]
  inboundReceipts: Row[]
  customers: Row[]
  consentStates: Row[]
  consentEvents: Row[]
  blacklist: Row[]
  contactHistory: Row[]
}): CustomerSmsOptIn[] {
  const { blockedPhones, blockedCustomers, savedEvidence } =
    smsConsentProtection({
      consentStates,
      consentEvents,
      blacklist,
      contactHistory,
    })

  const customersByPhone = new Map<string, Row[]>()
  for (const row of customers) {
    const phone = normalizeFillPhone(string(row.phone))
    if (!phone) continue
    const matches = customersByPhone.get(phone) ?? []
    matches.push(row)
    customersByPhone.set(phone, matches)
  }

  const receiptsBySid = new Map(
    inboundReceipts
      .filter((receipt) => receipt.status === 'persisted')
      .map((receipt) => [string(receipt.message_sid), receipt]),
  )
  const pendingByCustomer = new Map<string, CustomerSmsOptIn>()
  for (const message of messages) {
    const metadata = message.metadata as Row | null
    if (
      message.content !== SMS_OPT_IN_REPLY ||
      message.agent !== 'inbound_sms' ||
      message.channel !== 'sms' ||
      message.role !== 'user' ||
      normalizeFillPhone(string(metadata?.to_number)) !== businessPhone
    )
      continue
    const sid = messageSid(message)
    if (!smsOptInSidPattern.test(sid)) continue
    const receipt = receiptsBySid.get(sid)
    const payload = receipt?.event_payload as Row | null | undefined
    if (
      !receipt ||
      receipt.conversation_id !== message.session_id ||
      payload?.message_id !== sid ||
      payload?.channel !== 'sms'
    )
      continue
    const receivedAt = string(receipt.received_at)
    const receivedTime = Date.parse(receivedAt)
    if (!Number.isFinite(receivedTime) || receivedTime > Date.now()) continue

    const phone = normalizeFillPhone(string(message.from_identity))
    if (!phone || blockedPhones.has(phone)) continue
    const matchingCustomers = customersByPhone.get(phone)
    if (matchingCustomers?.length !== 1) continue
    const customer = matchingCustomers[0]
    const customerId = string(customer.id)
    if (
      !customerId ||
      customer.is_internal === true ||
      blockedCustomers.has(customerId)
    )
      continue

    const previous = pendingByCustomer.get(customerId)
    if (previous && Date.parse(previous.receivedAt) >= receivedTime) continue
    pendingByCustomer.set(customerId, {
      sid,
      customerId,
      name: string(customer.full_name),
      phone,
      receivedAt,
    })
  }
  return Array.from(pendingByCustomer.values())
    .filter(
      ({ sid, customerId }) =>
        !savedEvidence.has(evidenceReference(sid, customerId)),
    )
    .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))
}

export async function reviewCustomerSmsOptIns(db: Db, businessPhone: string) {
  const messages: Row[] = []
  const pageSize = 200
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const { data, error } = await db
      .from('ai_chat_logs')
      .select(
        'id, agent, channel, role, content, from_identity, session_id, metadata',
      )
      .eq('agent', 'inbound_sms')
      .eq('channel', 'sms')
      .eq('role', 'user')
      .eq('content', SMS_OPT_IN_REPLY)
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    messages.push(...(data ?? []))
    if (!data || data.length < pageSize) break
    if (offset + pageSize >= 50_000)
      throw new Error('The consent inbox exceeded the review limit.')
  }
  const sids = [...new Set(messages.map(messageSid))].filter((sid) =>
    smsOptInSidPattern.test(sid),
  )
  if (!sids.length) return []

  const inboundReceipts: Row[] = []
  for (let offset = 0; offset < sids.length; offset += 100) {
    const { data, error } = await db
      .from('mcp_inbound_event_ledger')
      .select(
        'message_sid, status, conversation_id, received_at, event_payload',
      )
      .in('message_sid', sids.slice(offset, offset + 100))
      .eq('status', 'persisted')
    if (error) throw error
    inboundReceipts.push(...(data ?? []))
  }
  const [customers, history] = await Promise.all([
    readGapRows(db, 'ops_customers'),
    readSmsConsentHistory(db),
  ])
  return findCustomerSmsOptIns({
    businessPhone,
    messages,
    inboundReceipts,
    customers,
    ...history,
  })
}

export async function recordCustomerSmsOptIns(
  db: Db,
  ownerId: string,
  candidates: CustomerSmsOptIn[],
) {
  await writeOwnerAttestations(
    db,
    ownerId,
    candidates.map(({ customerId, phone, sid, receivedAt }) => ({
      customerId,
      phone,
      consentText: `Customer SMS received ${receivedAt}: ${SMS_OPT_IN_REPLY}`,
      evidenceRef: evidenceReference(sid, customerId),
    })),
  )
}

async function writeOwnerAttestations(
  db: Db,
  ownerId: string,
  entries: Array<{
    customerId: string
    phone: string
    consentText: string
    evidenceRef: string
  }>,
) {
  const recordedAt = new Date().toISOString()
  const { error } = await db.from('ops_sms_consent_events').insert(
    entries.map(({ customerId, phone, consentText, evidenceRef }) => ({
      customer_id: customerId,
      user_id: ownerId,
      phone,
      action: 'owner_attested_existing_permission',
      source: 'owner_attestation',
      consent_text: consentText,
      owner_attested_at: recordedAt,
      evidence_ref: evidenceRef,
    })),
  )
  if (error) throw error
}

export function getCustomerSmsStatuses(
  customers: Row[],
  history: SmsConsentHistory,
  staff: Row[],
  now = new Date(),
) {
  const { blockedPhones, blockedCustomers } = smsConsentProtection(history)
  const activeOwners = new Set(
    staff
      .filter((row) => row.role === 'owner' && row.is_active)
      .map((row) => row.user_id),
  )
  const permissions = new Set(
    indexHousecallSmsOptIns(history.housecallOptIns ?? [], now).keys(),
  )
  for (const row of history.consentStates) {
    const phone = normalizeFillPhone(string(row.phone_normalized))
    if (
      phone &&
      row.status === 'opted_in' &&
      string(row.disclosure).trim() &&
      Date.parse(string(row.consented_at)) <= now.getTime()
    ) {
      permissions.add(`${row.customer_id}:${phone}`)
    }
  }
  for (const row of history.consentEvents) {
    const phone = normalizeFillPhone(string(row.phone))
    if (
      phone &&
      row.action === 'owner_attested_existing_permission' &&
      row.source === 'owner_attestation' &&
      activeOwners.has(row.user_id) &&
      string(row.consent_text).trim() &&
      string(row.evidence_ref).endsWith(`#customer=${row.customer_id}`) &&
      Date.parse(string(row.owner_attested_at)) <= now.getTime()
    ) {
      permissions.add(`${row.customer_id}:${phone}`)
    }
  }
  return new Map(
    customers.map((customer): [string, CustomerSmsStatus] => {
      const id = string(customer.id)
      const phone = normalizeFillPhone(string(customer.phone))
      if (blockedCustomers.has(id) || (phone && blockedPhones.has(phone)))
        return [id, 'opted_out']
      if (!phone || customer.is_internal === true) return [id, 'unknown']
      return [id, permissions.has(`${id}:${phone}`) ? 'opted_in' : 'unknown']
    }),
  )
}

export async function loadCustomerSmsStatuses(db: Db, customers: Row[]) {
  const [history, staff, housecallOptIns] = await Promise.all([
    readSmsConsentHistory(db),
    readGapRows(db, 'staff_users'),
    readGapRows(db, 'ops_housecall_sms_opt_ins'),
  ])
  return getCustomerSmsStatuses(
    customers,
    { ...history, housecallOptIns },
    staff,
  )
}

type ManualSmsResult =
  | { ok: true; status: 'opted_in' | 'opted_out' }
  | { ok: false; status: 400 | 404 | 409; error: string }

export async function updateCustomerSmsStatus(
  db: Db,
  ownerId: string,
  customerId: string,
  change: ManualSmsStatusChange,
): Promise<ManualSmsResult> {
  const { data: customer, error } = await db
    .from('ops_customers')
    .select('id, phone, is_internal')
    .eq('id', customerId)
    .maybeSingle()
  if (error) throw error
  if (!customer || customer.is_internal)
    return { ok: false, status: 404, error: 'Customer not found.' }

  const phone = normalizeFillPhone(customer.phone)
  if (!phone || phone !== normalizeFillPhone(change.phone)) {
    return {
      ok: false,
      status: 409,
      error:
        'The customer phone changed. Refresh the customer list and review it again.',
    }
  }
  const history = await readSmsConsentHistory(db)
  const blocked = smsConsentProtection(history)
  const isBlocked =
    blocked.blockedCustomers.has(customerId) || blocked.blockedPhones.has(phone)

  if (change.status === 'opted_out') {
    if (!isBlocked) {
      const timestamp = new Date().toISOString()
      const values = {
        phone_normalized: phone,
        status: 'opted_out',
        source: 'owner_manual_opt_out',
        opted_out_at: timestamp,
        updated_at: timestamp,
      }
      const { error: insertError } = await db
        .from('sms_marketing_consents')
        .upsert(
          { customer_id: customerId, ...values },
          { onConflict: 'customer_id', ignoreDuplicates: true },
        )
      if (insertError) throw insertError
      const { error: updateError } = await db
        .from('sms_marketing_consents')
        .update(values)
        .eq('customer_id', customerId)
        .neq('status', 'opted_out')
        .is('opted_out_at', null)
      if (updateError) throw updateError
    }
    return { ok: true, status: 'opted_out' }
  }

  if (isBlocked)
    return {
      ok: false,
      status: 409,
      error:
        'There is an SMS opt-out or do-not-contact record for this customer or number.',
    }
  if (change.consentDate > mountainDateKey(new Date()))
    return {
      ok: false,
      status: 400,
      error: 'Enter the date the customer gave permission.',
    }

  const evidenceKey = createHash('sha256')
    .update(JSON.stringify([phone, ownerId, change.method, change.evidence]))
    .digest('hex')
  const evidenceRef = `manual-sms:${evidenceKey}#customer=${customerId}`
  if (!blocked.savedEvidence.has(evidenceRef)) {
    await writeOwnerAttestations(db, ownerId, [
      {
        customerId,
        phone,
        evidenceRef,
        consentText: [
          `Written SMS marketing permission: ${smsOptInMethods[change.method]}`,
          `Customer consent date: ${change.consentDate}`,
          `Evidence reference: ${change.evidence}`,
          change.agreement,
        ].join('\n'),
      },
    ])
  }
  return { ok: true, status: 'opted_in' }
}
