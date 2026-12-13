import type { createAdminClient } from '@/supabase/server'
import { mountainDateKey } from './calendar-dates'
import { normalizeFillPhone } from './tomorrow-fill-rules'
import type { CustomerSmsStatus } from './customer-sms-status'

type Db = ReturnType<typeof createAdminClient>

export type CustomerLastService = {
  date: string
  source: 'operations' | 'housecall_pro' | 'quickbooks'
}

type CustomerIdentity = { id: string; quickbooks_customer_id: string | null }
type DatedCustomer = { customerId: string; date: string }

export function latestCustomerService(
  operations: DatedCustomer[],
  housecallPro: DatedCustomer[],
  quickbooks: DatedCustomer[],
  today: string,
) {
  const latest = new Map<string, CustomerLastService>()
  const add = (
    rows: DatedCustomer[],
    source: CustomerLastService['source'],
  ) => {
    for (const { customerId, date } of rows) {
      if (!customerId || !date || date > today) continue
      const current = latest.get(customerId)
      if (
        !current ||
        (date > current.date &&
          (source !== 'quickbooks' || current.source === 'quickbooks'))
      ) {
        latest.set(customerId, { date, source })
      }
    }
  }
  add(operations, 'operations')
  add(housecallPro, 'housecall_pro')
  add(quickbooks, 'quickbooks')
  return latest
}

export function filterDirectoryCustomers<T extends { id: string }>(
  customers: T[],
  options: {
    smsStatus: CustomerSmsStatus | null
    statuses: Map<string, CustomerSmsStatus> | null
    through: string
    oldestFirst: boolean
    lastService: Map<string, CustomerLastService>
  },
) {
  const matches = customers.filter(({ id }) => {
    if (options.smsStatus && options.statuses?.get(id) !== options.smsStatus)
      return false
    if (!options.through) return true
    const service = options.lastService.get(id)
    return Boolean(service && service.date <= options.through)
  })
  if (options.oldestFirst) {
    const dateOf = (id: string) =>
      options.lastService.get(id)?.date ?? '9999-12-31'
    matches.sort((a, b) => dateOf(a.id).localeCompare(dateOf(b.id)))
  }
  return matches
}

export async function readCustomerDirectoryPages<T>(
  read: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = []
  const size = 500
  for (let from = 0; ; from += size) {
    const { data, error } = await read(from, from + size - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < size) return rows
  }
}

export async function loadCustomerLastService(
  db: Db,
  customers: CustomerIdentity[],
  scopeToSelection: boolean,
) {
  if (customers.length === 0) return new Map<string, CustomerLastService>()
  const today = mountainDateKey(new Date())
  const ids = customers.map((customer) => customer.id)
  const qbCustomers = new Map<string, string[]>()
  for (const { id, quickbooks_customer_id } of customers) {
    if (!quickbooks_customer_id) continue
    const matches = qbCustomers.get(quickbooks_customer_id) ?? []
    matches.push(id)
    qbCustomers.set(quickbooks_customer_id, matches)
  }

  const [ops, hcp, qb] = await Promise.all([
    readCustomerDirectoryPages((from, to) => {
      let query = db
        .from('ops_appointments')
        .select('customer_id, appointment_date')
        .eq('status', 'completed')
        .eq('kind', 'service')
        .lte('appointment_date', today)
        .order('id')
      if (scopeToSelection) query = query.in('customer_id', ids)
      return query.range(from, to)
    }),
    readCustomerDirectoryPages((from, to) => {
      let query = db
        .from('hcp_customer_history')
        .select('ops_customer_id, last_service_date_hcp')
        .not('ops_customer_id', 'is', null)
        .not('last_service_date_hcp', 'is', null)
        .order('hcp_id')
      if (scopeToSelection) query = query.in('ops_customer_id', ids)
      return query.range(from, to)
    }),
    qbCustomers.size > 0
      ? readCustomerDirectoryPages((from, to) => {
          let query = db
            .from('qb_historical_transactions')
            .select('qb_customer_id, txn_date')
            .eq('txn_type', 'invoice')
            .gt('total', 0)
            .not('qb_customer_id', 'is', null)
            .lte('txn_date', today)
            .order('qb_txn_id')
          if (scopeToSelection)
            query = query.in('qb_customer_id', [...qbCustomers.keys()])
          return query.range(from, to)
        })
      : [],
  ])

  return latestCustomerService(
    ops.map((row) => ({
      customerId: row.customer_id,
      date: row.appointment_date,
    })),
    hcp.map((row) => ({
      customerId: row.ops_customer_id,
      date: row.last_service_date_hcp,
    })),
    qb.flatMap((row) =>
      (qbCustomers.get(row.qb_customer_id) ?? []).map((customerId) => ({
        customerId,
        date: row.txn_date,
      })),
    ),
    today,
  )
}

type SmsHistoryCustomer = {
  id: string
  phone: string | null
  is_internal?: boolean
}

export async function loadHousecallSmsOptInHistory(
  db: Db,
  customers: SmsHistoryCustomer[],
  scoped: boolean,
) {
  const observed = new Map<string, string>()
  if (!customers.length) return observed
  const phones = new Map(
    customers
      .filter((customer) => !customer.is_internal)
      .map((customer) => [customer.id, normalizeFillPhone(customer.phone)]),
  )
  if (!phones.size) return observed
  const rows = await readCustomerDirectoryPages((from, to) => {
    let query = db
      .from('ops_housecall_sms_opt_ins')
      .select('customer_id, phone, export_observed_at')
      .order('customer_id')
      .order('archive_sha256')
    if (scoped) query = query.in('customer_id', [...phones.keys()])
    return query.range(from, to)
  })
  for (const row of rows) {
    if (phones.get(row.customer_id) !== row.phone) continue
    const previous = observed.get(row.customer_id)
    if (!previous || row.export_observed_at > previous)
      observed.set(row.customer_id, row.export_observed_at)
  }
  return observed
}
