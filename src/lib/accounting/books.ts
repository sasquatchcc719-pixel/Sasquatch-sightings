import { createHash } from 'node:crypto'
import { z } from 'zod'
import { isVoidedQBInvoice } from '@/lib/quickbooks-api'
import { getValidQBAccessToken } from '@/lib/quickbooks-auth'
import { createAdminClient } from '@/supabase/server'
import {
  accounts,
  account,
  month,
  statement,
  suggest,
  register,
  offset,
  type Statement,
  type Report,
} from './review'

export const digest = (s: string) =>
  createHash('sha256').update(s).digest('hex')
type Db = ReturnType<typeof createAdminClient>
export type Actor = { user: string; client: string }
export const period = z.object({ account, month }).strict()
export const reviewInput = period.extend({
  section: z
    .enum(['statement', 'register', 'exceptions', 'changes'])
    .default('exceptions'),
  offset: z.number().int().min(0).max(6000).default(0),
})
export type Period = z.infer<typeof period>
export const output = z.object({ status: z.string() }).passthrough()
export const fields =
  'account,starts,ends,opening_cents,closing_cents,source_hash,lines'
export const selectedAccounts = {
  checking: '136',
  card: '1150040000',
  savings: '164',
} as const

export async function connection() {
  const auth = await getValidQBAccessToken()
  if (!auth) throw new Error('QuickBooks connection unavailable')
  const { realmId, accessToken } = auth
  const company = digest(realmId)
  async function request<T>(
    path: string,
    body?: Record<string, unknown>,
    requestId?: string,
  ): Promise<T> {
    const response = await fetch(
      'https://quickbooks.api.intuit.com/v3/company/' +
        encodeURIComponent(realmId) +
        path +
        (path.includes('?') ? '&' : '?') +
        'minorversion=75' +
        (requestId ? '&requestid=' + requestId : ''),
      {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(17000),
      },
    )
    if (!response.ok)
      throw new Error('QuickBooks request failed (' + response.status + ')')
    return response.json()
  }
  return { company, request, db: createAdminClient() }
}
export type Books = Awaited<ReturnType<typeof connection>>
export async function authorize(ctx: Books, actor: Actor, edit: boolean) {
  const { data, error } = await ctx.db.rpc('can_review_books', {
    p_user: z.uuid().parse(actor.user),
    p_client: z.uuid().parse(actor.client),
    p_company: ctx.company,
    p_edit: edit,
  })
  if (error || data !== true)
    throw new Error('This connection has no active accounting permission')
}

export async function statements(
  db: Db,
  company: string,
  acct: Statement['account'],
  from: string,
  to: string,
) {
  const { data, error } = await db
    .from('accounting_statements')
    .select(fields)
    .eq('company', company)
    .eq('account', acct)
    .gte('ends', from)
    .lte('ends', to)
    .order('ends')
  if (error) throw new Error('Statement coverage unavailable')
  return z.array(statement).parse(data)
}
export async function loadMonth(ctx: Books, input: Period) {
  const first = input.month + '-01'
  const last = new Date(
    Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0),
  )
    .toISOString()
    .slice(0, 10)
  const available = await statements(
    ctx.db,
    ctx.company,
    input.account,
    offset(first, -50),
    offset(last, 46),
  )
  const current = available.filter((s) => s.ends.startsWith(input.month))
  if (current.length > 1) throw new Error('Review duplicate statement periods')
  const stmt = current[0] as Statement | undefined
  const start = stmt?.starts ?? first,
    end = stmt?.ends ?? last
  const previous = available.filter((s) => s.ends < start).at(-1)
  const continuity =
    !previous || !stmt
      ? 'unverified'
      : offset(previous.ends, 1) === start &&
          previous.closing_cents === stmt.opening_cents
        ? 'agrees'
        : 'broken'
  const id = selectedAccounts[input.account]
  const config = accounts[input.account]
  const since = offset(start, -7)
  const reg = id
    ? register(
        await ctx.request<Report>(
          '/reports/GeneralLedger?start_date=' +
            since +
            '&end_date=' +
            end +
            '&accounting_method=Accrual&account=' +
            id,
        ),
        id,
        config.card,
        since,
        end,
      )
    : null
  const entries = reg?.entries ?? []
  const opening = reg
    ? reg.opening +
      entries.filter((b) => b.date < start).reduce((n, b) => n + b.cents, 0)
    : null
  const coverage = available
    .flatMap((s) => s.lines)
    .filter((l) => l.date >= offset(start, -7) && l.date <= offset(end, 7))
  const acct = input.account
  const context =
    acct !== 'card' && stmt
      ? {
          account: acct,
          other: (
            await statements(
              ctx.db,
              ctx.company,
              acct === 'checking' ? 'savings' : 'checking',
              offset(first, -50),
              offset(last, 46),
            )
          ).flatMap((s) => s.lines),
        }
      : undefined
  const possible = suggest(coverage, entries, context)
  const rows = possible.rows
    .filter(
      (row) =>
        coverage[row.index].date >= start && coverage[row.index].date <= end,
    )
    .map((row, index) => ({
      line: index + 1,
      ...coverage[row.index],
      status: !id ? 'unmapped' : row.status,
      candidates: row.ids.slice(0, 10).map((i) => entries[i]),
      candidate_count: row.ids.length,
    }))
  const linked = new Set(
    rows.flatMap((r) =>
      r.status === 'same_day' ||
      r.status === 'date_shift' ||
      r.status === 'paired_transfer'
        ? r.candidates
        : [],
    ),
  )
  const periodEntries = entries.filter((e) => e.date >= start)
  const outstanding = periodEntries.filter((e) => !linked.has(e))
  const exceptions = rows.filter(
    (r) =>
      r.status === 'possible_duplicate_income' ||
      r.status === 'check_sales_review' ||
      r.status === 'transfer_review' ||
      r.status === 'ambiguous' ||
      r.status === 'unmatched' ||
      r.status === 'unmapped',
  )
  const summary = {
    status: !stmt
      ? 'missing_statement'
      : !reg
        ? 'no_book_account'
        : 'review_required',
    account: input.account,
    month: input.month,
    start,
    end,
    continuity,
    basis:
      'USD cents. Debits reduce cash. Card debt is negative. Matches are suggestions. Cash invoices intentionally stay outside QuickBooks.',
    statement_opening: stmt?.opening_cents ?? null,
    statement_closing: stmt?.closing_cents ?? null,
    book_opening: opening,
    book_closing: reg?.closing ?? null,
    opening_gap: stmt && opening !== null ? opening - stmt.opening_cents : null,
    closing_gap: stmt && reg ? reg.closing - stmt.closing_cents : null,
    statement_rows: stmt ? rows.length : null,
    book_postings: reg ? periodEntries.length : null,
    paired_transfers: stmt
      ? rows.filter((r) => r.status === 'paired_transfer').length
      : null,
    proposed: stmt && reg ? linked.size : null,
    check_sales_reviews: stmt
      ? exceptions.filter(
          (r) =>
            r.status === 'check_sales_review' ||
            r.status === 'possible_duplicate_income',
        ).length
      : null,
    statement_exceptions: stmt ? exceptions.length : null,
    book_exceptions: stmt && reg ? outstanding.length : null,
  }
  return { summary, rows, stmt, periodEntries, outstanding, exceptions }
}

// Paid Square invoices can have no pending sync or payment polling job.
// Review their saved IDs alongside open invoices without changing either system.
async function voidedInvoiceLinks(ctx: Books, start: string, end: string) {
  const flags: {
    source: 'sightings'
    status: 'voided_invoice_link'
    invoice_number: number
    quickbooks_invoice_id: string
  }[] = []
  const size = 100
  for (let skip = 0; ; skip += size) {
    const { data, error } = await ctx.db
      .from('ops_invoices')
      .select(
        'invoice_number,quickbooks_invoice_id,ops_appointments!inner(appointment_date)',
      )
      .gte('ops_appointments.appointment_date', start)
      .lte('ops_appointments.appointment_date', end)
      .in('status', ['ready', 'pending', 'sent', 'paid'])
      .or('payment_method.is.null,payment_method.neq.cash')
      .not('quickbooks_invoice_id', 'is', null)
      .order('id')
      .range(skip, skip + size - 1)
    if (error || !data) throw new Error('Sightings invoice links unavailable')
    if (!data.length) break
    const ids = [
      ...new Set(data.map((row) => String(row.quickbooks_invoice_id))),
    ]
    if (ids.some((id) => !/^\d+$/.test(id)))
      throw new Error('Invalid QuickBooks invoice ID')
    const query = `SELECT * FROM Invoice WHERE Id IN (${ids.map((id) => `'${id}'`).join(',')})`
    const result = await ctx.request<{
      QueryResponse: {
        Invoice?: { Id: string; TotalAmt?: number; PrivateNote?: string }[]
      }
    }>('/query?query=' + encodeURIComponent(query))
    const records = new Map(
      result.QueryResponse.Invoice?.map((row) => [row.Id, row]),
    )
    for (const { invoice_number, quickbooks_invoice_id } of data) {
      const invoice = records.get(quickbooks_invoice_id)
      if (invoice && isVoidedQBInvoice(invoice)) {
        flags.push({
          source: 'sightings',
          status: 'voided_invoice_link',
          invoice_number,
          quickbooks_invoice_id,
        })
      }
    }
    if (data.length < size) break
  }
  return flags
}

export async function readBooks(
  ctx: Books,
  input: z.infer<typeof reviewInput>,
) {
  const { section, offset: skip } = input,
    limit = 25
  if (section === 'changes') {
    const { data, error } = await ctx.db
      .from('accounting_category_events')
      .select('phase,purchase_id,evidence,recorded_at')
      .eq('company', ctx.company)
      .eq('evidence->>account', input.account)
      .eq('evidence->>month', input.month)
      .order('recorded_at', { ascending: false })
      .range(skip, skip + limit)
    if (error || !data) throw new Error('Audit history unavailable')
    return {
      status: 'category_history',
      rows: data.slice(0, limit),
      next: data.length > limit ? skip + limit : null,
    }
  }
  const m = await loadMonth(ctx, input)
  const voids =
    section === 'exceptions' && input.account === 'checking'
      ? await voidedInvoiceLinks(ctx, m.summary.start, m.summary.end)
      : []
  const results =
    section === 'register'
      ? m.periodEntries
      : section === 'statement'
        ? m.rows
        : [
            ...voids,
            ...m.exceptions.map((r) => ({ source: 'statement', ...r })),
            ...m.outstanding.map((b) => ({ source: 'books', ...b })),
          ]
  return {
    ...m.summary,
    section,
    rows: results.slice(skip, skip + limit),
    next: skip + limit < results.length ? skip + limit : null,
  }
}
