import { paymentMethods } from '@/lib/accounting/payment-methods'
import type { Books } from './books'
import { days, offset } from './review'

type Purchase = {
  Id: string
  TxnDate: string
  TotalAmt: number
  Credit?: boolean
  AccountRef: { value: string }
  Line: { AccountBasedExpenseLineDetail?: { AccountRef?: { value: string } } }[]
}
type Submission = {
  created_at: string
  amount: number | null
  category: string
  note: string | null
}
type Attachment = {
  ContentType?: string
  AttachableRef?: { EntityRef?: { type: string; value: string } }[]
}
export type FuelIssue = {
  group: 'debit' | 'credit' | 'review'
  day: string
  amount: number | null
  source: string
  issue: string
}

const localDate = (date: Date) =>
  date.toLocaleDateString('sv-SE', { timeZone: 'America/Denver' })
const methods: Record<string, string> = {
  [paymentMethods.debit.id]: paymentMethods.debit.card,
  [paymentMethods.credit.id]: paymentMethods.credit.card,
  '153': 'Legacy credit card',
}
const isFuel = (p: Purchase) =>
  !p.Credit &&
  p.TotalAmt > 0 &&
  !!methods[p.AccountRef.value] &&
  p.Line.some(
    (l) => l.AccountBasedExpenseLineDetail?.AccountRef?.value === '123',
  )

// Dates and totals identify candidates only. Never create, delete or link from a suggestion.
export function fuelReview(
  purchases: Purchase[],
  receipts: Submission[],
  images: Set<string>,
) {
  const entries = purchases.filter(isFuel)
  const photos = receipts
    .filter((r) => r.category === 'gas')
    .map((r) => ({ ...r, day: localDate(new Date(r.created_at)) }))
  const matches = (p: Purchase, r: { day: string; amount: number | null }) =>
    p.TotalAmt === r.amount && days(p.TxnDate, r.day) <= 7
  const issues: FuelIssue[] = []
  for (const p of entries) {
    const method = methods[p.AccountRef.value]
    const candidates = photos.filter((r) => matches(p, r))
    const other = entries.some(
      (q) =>
        q.Id !== p.Id && matches(p, { day: q.TxnDate, amount: q.TotalAmt }),
    )
    const note = candidates[0]?.note?.split(' · ')[0].toLowerCase()
    let issue = ''
    if (p.AccountRef.value === '153') issue = 'Review legacy account'
    else if (
      other ||
      candidates.length > 1 ||
      candidates.some((r) =>
        entries.some((q) => p.Id !== q.Id && matches(q, r)),
      )
    )
      issue = 'Multiple possible matches'
    else if (
      note &&
      /^paid by business (debit|credit) card( [0-9]{4})?$/.test(note) &&
      note !== 'paid by ' + method.toLowerCase() &&
      note !== 'paid by ' + method.toLowerCase().replace(/ [0-9]{4}$/, '')
    )
      issue = 'Check payment method'
    else if (!images.has(p.Id))
      issue = candidates.length
        ? 'Check photo before attaching'
        : 'No matching photo found'
    if (issue)
      issues.push({
        group:
          p.AccountRef.value === paymentMethods.debit.id
            ? 'debit'
            : p.AccountRef.value === paymentMethods.credit.id
              ? 'credit'
              : 'review',
        day: p.TxnDate,
        amount: p.TotalAmt,
        source: method + ' #' + p.Id,
        issue,
      })
  }
  for (const r of photos) {
    if (!entries.some((p) => matches(p, r)))
      issues.push({
        group: 'review',
        day: r.day,
        amount: r.amount,
        source: 'Sightings',
        issue: r.amount
          ? 'Check total, date or category'
          : 'Check total on photo',
      })
  }
  return issues.sort((a, b) => b.day.localeCompare(a.day))
}

export async function recentFuel(ctx: Books, now = new Date()) {
  const end = localDate(now),
    start = offset(end, -29),
    since = offset(start, -7)
  async function query<T>(type: string, where: string) {
    const response = await ctx.request<{ QueryResponse: Record<string, T[]> }>(
      '/query?query=' +
        encodeURIComponent(
          'select * from ' + type + ' where ' + where + ' MAXRESULTS 1000',
        ),
    )
    const list = response.QueryResponse[type] ?? []
    if (list.length >= 1000) throw Error('Incomplete receipt review')
    return list
  }
  const purchases = await query<Purchase>(
    'Purchase',
    "TxnDate >= '" + since + "' AND TxnDate <= '" + end + "'",
  )
  const { data, error } = await ctx.db
    .from('ops_tech_receipts')
    .select('created_at,amount,category,note')
    .eq('category', 'gas')
    .gte('created_at', since + 'T00:00:00Z')
    .limit(1000)
  if (error || !data || data.length >= 1000)
    throw Error('Receipt history unavailable')
  const ids = purchases.filter(isFuel).map((p) => p.Id)
  const images = new Set<string>()
  for (let i = 0; i < ids.length; i += 40) {
    const batch = ids.slice(i, i + 40)
    if (!batch.every((id) => /^\d+$/.test(id)))
      throw Error('Invalid purchase reference')
    const list = await query<Attachment>(
      'Attachable',
      "AttachableRef.EntityRef.Type = 'Purchase' and AttachableRef.EntityRef.value in ('" +
        batch.join("','") +
        "')",
    )
    for (const file of list) {
      if (!file.ContentType?.startsWith('image/')) continue
      for (const ref of file.AttachableRef ?? [])
        if (ref.EntityRef?.type === 'Purchase') images.add(ref.EntityRef.value)
    }
  }
  return fuelReview(purchases, data, images).filter(
    (r) => r.day >= start && r.day <= end,
  )
}
