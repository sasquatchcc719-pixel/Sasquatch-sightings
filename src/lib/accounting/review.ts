import { paymentMethods } from '@/lib/accounting/payment-methods'
import { z } from 'zod'

export const accounts = {
  checking: { label: paymentMethods.debit.account, card: false },
  card: { label: paymentMethods.credit.account, card: true },
  savings: { label: 'Tax savings', card: false },
} as const
export const account = z.enum(['checking', 'card', 'savings'])
export const month = z.string().regex(/^20[2-9]\d-(0[1-9]|1[0-2])$/)
const cents = z.number().int().safe().min(-1e12).max(1e12)
const line = z
  .object({
    date: z.iso.date(),
    cents,
    name: z.string().max(150),
    page: z.number().int().positive(),
  })
  .strict()
export const statement = z
  .object({
    account,
    starts: z.iso.date(),
    ends: z.iso.date(),
    opening_cents: cents,
    closing_cents: cents,
    source_hash: z.string().regex(/^[a-f0-9]{64}$/),
    lines: z.array(line).max(3000),
  })
  .strict()
  .refine(
    (s) =>
      s.starts <= s.ends &&
      days(s.starts, s.ends) <= 45 &&
      s.lines.every((l) => l.date >= s.starts && l.date <= s.ends) &&
      s.lines.reduce((a, l) => a + l.cents, s.opening_cents) ===
        s.closing_cents,
    'Statement is incomplete or out of balance',
  )
export type Statement = z.infer<typeof statement>
export type Entry = { date: string; cents: number; name: string }
export type Posting = Entry & {
  id: string
  kind: string
  category: string
  categoryId?: string
}
export type Register = { opening: number; closing: number; entries: Posting[] }
export function days(a: string, b: string) {
  return Math.abs(Date.parse(a) - Date.parse(b)) / 86400000
}
export function offset(date: string, n: number) {
  return new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10)
}
export function compact(s: string) {
  return (
    s
      // A transfer's MM/DD plus a four-digit suffix isn't a six-digit identifier.
      .replace(
        /(\btransfer (?:deposit|withdrawal)) \d{2}\/\d{2} (\d{4})$/i,
        '$1 XX/XX $2',
      )
      .replace(/(?:\d[ -]?){6,}/g, '… ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 130)
  )
}
export function money(value: string) {
  if (!/^-?(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(value))
    throw new Error('Invalid register amount')
  return cents.parse(Math.round(Number(value) * 100))
}

type Cells = { value: string; id?: string }[]
type Row = {
  Header?: { ColData: Cells }
  Rows?: { Row: Row[] }
  ColData?: Cells
  Summary?: { ColData: Cells }
}
export type Report = {
  Header: {
    ReportName: string
    ReportBasis: string
    StartPeriod: string
    EndPeriod: string
    Currency: string
  }
  Columns: { Column: { MetaData?: { Name: string; Value: string }[] }[] }
  Rows: { Row: Row[] }
}
export function register(
  report: Report,
  accountId: string,
  card: boolean,
  start: string,
  end: string,
): Register {
  const h = report.Header
  if (
    h.ReportName !== 'GeneralLedger' ||
    h.ReportBasis !== 'Accrual' ||
    h.Currency !== 'USD' ||
    h.StartPeriod !== start ||
    h.EndPeriod !== end
  )
    throw new Error('QuickBooks coverage mismatch')
  const keys = report.Columns.Column.map(
    (c) => c.MetaData?.find((x) => x.Name === 'ColKey')?.Value,
  )
  if (
    keys.join(',') !==
    'tx_date,txn_type,doc_num,name,memo,split_acc,subt_nat_amount,rbal_nat_amount'
  )
    throw new Error('Unexpected register format')
  const matches: Row[] = []
  function walk(rows: Row[]) {
    for (const row of rows) {
      if (row.Header?.ColData[0].id === accountId) matches.push(row)
      if (row.Rows) walk(row.Rows.Row)
    }
  }
  walk(report.Rows.Row)
  if (matches.length !== 1)
    throw new Error('Account register missing or ambiguous')
  const section = matches[0],
    entries: Posting[] = []
  const sign = card ? -1 : 1
  let opening = 0,
    balance = 0
  for (const [i, row] of (section.Rows?.Row ?? []).entries()) {
    if (!row.ColData || row.ColData.length !== 8)
      throw new Error('Incomplete register row')
    const [date, kind, , name, memo, category, amt, bal] = row.ColData
    if (!i && date.value === 'Beginning Balance') {
      opening = balance = sign * money(bal.value)
      continue
    }
    if (
      !kind.id ||
      !kind.value ||
      !z.iso.date().safeParse(date.value).success ||
      date.value < start ||
      date.value > end
    )
      throw new Error('Missing or out-of-range posting')
    const amount = sign * money(amt.value)
    balance += amount
    if (balance !== sign * money(bal.value))
      throw new Error('Register running balance mismatch')
    entries.push({
      date: date.value,
      id: kind.id,
      kind: kind.value,
      cents: amount,
      name: compact(name.value + ' ' + memo.value),
      category: compact(category.value),
      categoryId: category.id,
    })
  }
  const subtotal = section.Summary?.ColData[6]?.value
  if (
    subtotal === undefined ||
    balance - opening !== sign * money(subtotal || '0')
  )
    throw new Error('Register activity mismatch')
  return { entries, opening, closing: balance }
}

// A suggestion is never a clearing decision. Both sides must be unique inside
// the posting window. Do not silently resolve identical amounts by array order.
type TransferContext = { account: 'checking' | 'savings'; other: Entry[] }
const transfer = /\btransfer[- ](?:credit|debit|deposit|withdrawal) (\d{4})$/i
const mobileDeposit = /\bmobile (?:check )?deposit\b/i
export function suggest(
  bank: Entry[],
  books: (Entry & Partial<Posting>)[],
  context?: TransferContext,
) {
  const candidates = bank.map((line) =>
    books.flatMap((b, i) =>
      b.cents === line.cents && days(b.date, line.date) <= 7 ? [i] : [],
    ),
  )
  // Only narrow repeated transfers when both statements and the register
  // independently support the same posting. Never use this for purchases.
  const transferRows = new Set<number>()
  const paired = new Map<number, number>()
  if (context)
    for (const [i, line] of bank.entries()) {
      if (!transfer.test(line.name)) continue
      transferRows.add(i)
      const opposite = context.other.filter(
        (b) =>
          b.date === line.date &&
          b.cents === -line.cents &&
          transfer.test(b.name),
      )
      if (
        opposite.length !== 1 ||
        bank.filter(
          (b) =>
            b.date === line.date &&
            b.cents === line.cents &&
            transfer.test(b.name),
        ).length !== 1
      )
        continue
      const savingsSuffix = transfer.exec(
        context.account === 'checking' ? line.name : opposite[0].name,
      )?.[1]
      if (!savingsSuffix) continue
      const near = candidates[i].filter((j) => {
        const b = books[j]
        return (
          (context.account === 'checking'
            ? b.category === 'U.S. Bank Tax Savings ' + savingsSuffix
            : b.categoryId
              ? b.categoryId === paymentMethods.debit.id
              : b.category === 'Business checking' ||
                b.category === accounts.checking.label) &&
          b.date <= line.date &&
          days(b.date, line.date) <= 2 &&
          /\btransfer\b/i.test(b.name) &&
          b.name.endsWith(savingsSuffix)
        )
      })
      if (near.length === 1) paired.set(i, near[0])
    }
  for (const [i, j] of paired) candidates[i] = [j]
  const uses = Array<number>(books.length).fill(0)
  for (const choices of candidates) for (const i of choices) uses[i]++
  const linked = new Set<number>()
  const rows = candidates.map((ids, i) => {
    const j = ids[0]
    if (transferRows.has(i)) {
      if (paired.has(i) && uses[j] === 1) {
        linked.add(j)
        return { index: i, status: 'paired_transfer', ids }
      }
      return { index: i, status: 'transfer_review', ids }
    }
    // Auto-post can create a second credit to Sales before the original
    // invoice payment appears. Never count that deposit as a clean match.
    if (
      context?.account === 'checking' &&
      bank[i].cents > 0 &&
      ids.some((k) => {
        const b = books[k]
        return (
          b.kind === 'Deposit' &&
          b.category === 'Sales' &&
          mobileDeposit.test(b.name)
        )
      })
    ) {
      if (!mobileDeposit.test(bank[i].name))
        return { index: i, status: 'ambiguous', ids }
      const hasPayment = ids.some((k) =>
        ['Payment', 'Receive Payment'].includes(books[k].kind ?? ''),
      )
      return {
        index: i,
        status: hasPayment ? 'possible_duplicate_income' : 'check_sales_review',
        ids,
      }
    }
    if (ids.length === 1 && uses[j] === 1) {
      linked.add(j)
      return {
        index: i,
        status: books[j].date === bank[i].date ? 'same_day' : 'date_shift',
        ids,
      }
    }
    return { index: i, status: ids.length ? 'ambiguous' : 'unmatched', ids }
  })
  return { rows, unpaired: books.flatMap((_, i) => (linked.has(i) ? [] : [i])) }
}
