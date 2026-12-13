import type { createAdminClient } from '@/supabase/server'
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
  const [customers, consentStates, consentEvents, blacklist, contactHistory] =
    await Promise.all(
      [
        'ops_customers',
        'sms_marketing_consents',
        'ops_sms_consent_events',
        'blacklist',
        'hcp_customer_history',
      ].map((table) => readGapRows(db, table)),
    )
  return findCustomerSmsOptIns({
    businessPhone,
    messages,
    inboundReceipts,
    customers,
    consentStates,
    consentEvents,
    blacklist,
    contactHistory,
  })
}

export async function recordCustomerSmsOptIns(
  db: Db,
  ownerId: string,
  candidates: CustomerSmsOptIn[],
) {
  const recordedAt = new Date().toISOString()
  const { error } = await db.from('ops_sms_consent_events').insert(
    candidates.map(({ customerId, phone, sid, receivedAt }) => ({
      customer_id: customerId,
      user_id: ownerId,
      phone,
      action: 'owner_attested_existing_permission',
      source: 'owner_attestation',
      consent_text: `Customer SMS received ${receivedAt}: ${SMS_OPT_IN_REPLY}`,
      owner_attested_at: recordedAt,
      evidence_ref: evidenceReference(sid, customerId),
    })),
  )
  if (error) throw error
}
