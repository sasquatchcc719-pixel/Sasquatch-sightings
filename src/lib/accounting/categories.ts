import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import {
  authorize,
  digest,
  loadMonth,
  period,
  selectedAccounts,
  type Books,
  type Actor,
} from './books'
import { compact, money } from './review'

const rules = [
  {
    test: /\bgoogle[ *]+ads(?:\d|\b)|\badwords\b/i,
    id: '29',
    name: 'Advertising & marketing',
  },
  {
    test: /\bvectorizer\.?ai\b/i,
    id: '107',
    name: 'Office expenses:Software & apps',
  },
  {
    test: /\bhiggsfield\b/i,
    id: '107',
    name: 'Office expenses:Software & apps',
  },
  {
    test: /\b(?:excellent supply|exc-supply|premier[x1] suppl)/i,
    id: '109',
    name: 'Supplies:Supplies & materials',
  },
]
export function category(name: string) {
  if (/\b(?:fee|refund|credit|payroll|transfer|reversal|return)\b/i.test(name))
    return
  const found = rules.filter((r) => r.test.test(name))
  return found.length === 1 ? found[0] : undefined
}
export const previewInput = period.extend({
  line: z.number().int().min(1).max(3000),
})
export const applyInput = previewInput.extend({
  proposal: z.string().regex(/^[a-f0-9]{64}$/),
  expires: z.number().int().positive(),
})
type Input = z.infer<typeof previewInput>
type Ref = { value: string; name?: string }
type Purchase = {
  Id: string
  SyncToken: string
  TotalAmt: number
  TxnDate: string
  PaymentType: string
  AccountRef: Ref
  Credit?: boolean
  PrivateNote?: string
  EntityRef?: Ref
  CurrencyRef?: Ref
  LinkedTxn?: unknown[]
  TxnTaxDetail?: { TotalTax?: number }
  Line: {
    Id: string
    Amount: number
    LinkedTxn?: unknown[]
    Description?: string
    DetailType: string
    AccountBasedExpenseLineDetail?: { AccountRef: Ref; BillableStatus?: string }
  }[]
}
type Account = {
  Id: string
  AccountType: string
  FullyQualifiedName: string
  Active: boolean
}
const hold = () =>
  new Error(
    'Held for review. An unambiguous bank match, supported merchant, open period and single ordinary expense line are required.',
  )
function fetchPurchase(ctx: Books, id: string) {
  if (!/^\d+$/.test(id)) throw hold()
  return ctx
    .request<{ Purchase: Purchase }>('/purchase/' + id)
    .then((r) => r.Purchase)
}
export function checkedLine(
  p: Purchase,
  posting: { id: string; date: string; cents: number },
  accountId: string,
  ruleId: string,
) {
  const l = p.Line[0],
    detail = l?.AccountBasedExpenseLineDetail
  if (
    !detail ||
    !l.Id ||
    !p.SyncToken ||
    p.Id !== posting.id ||
    p.AccountRef.value !== accountId ||
    p.TxnDate !== posting.date ||
    p.Line.length !== 1 ||
    l.DetailType !== 'AccountBasedExpenseLineDetail' ||
    p.Credit ||
    p.TotalAmt <= 0 ||
    l.Amount !== p.TotalAmt ||
    money(String(p.TotalAmt)) !== -posting.cents ||
    p.CurrencyRef?.value !== 'USD' ||
    p.LinkedTxn?.length ||
    l.LinkedTxn?.length ||
    (detail.BillableStatus && detail.BillableStatus !== 'NotBillable') ||
    p.TxnTaxDetail?.TotalTax ||
    !['Check', 'CreditCard', 'Cash'].includes(p.PaymentType) ||
    category(l.Description || p.PrivateNote || p.EntityRef?.name || '')?.id !==
      ruleId
  )
    throw hold()
  return detail
}
async function prepare(
  ctx: Books,
  actor: Actor,
  input: Input,
  expires: number,
) {
  const { rows, stmt, summary } = await loadMonth(ctx, input)
  const row = rows[input.line - 1],
    accountId = selectedAccounts[input.account]
  if (
    !row ||
    !stmt ||
    !accountId ||
    summary.continuity !== 'agrees' ||
    !['same_day', 'date_shift'].includes(row.status) ||
    row.candidates[0].kind !== 'Expense'
  )
    throw hold()
  const rule = category(row.name)
  if (!rule) throw hold()
  const posting = row.candidates[0]
  const p = await fetchPurchase(ctx, posting.id)
  if (
    category(
      p.Line[0]?.Description || p.PrivateNote || p.EntityRef?.name || '',
    ) !== rule
  )
    throw hold()
  const detail = checkedLine(p, posting, accountId, rule.id)
  const source = detail.AccountRef.value
  if (!/^\d+$/.test(source) || source === rule.id) throw hold()
  const [prefs, from, to] = await Promise.all([
    ctx.request<{
      Preferences: { AccountingInfoPrefs: { BookCloseDate?: string } }
    }>('/preferences'),
    ctx.request<{ Account: Account }>('/account/' + source),
    ctx.request<{ Account: Account }>('/account/' + rule.id),
  ])
  const pref = prefs.Preferences?.AccountingInfoPrefs,
    closed = pref?.BookCloseDate
  if (
    !pref ||
    (closed &&
      (!z.iso.date().safeParse(closed).success || p.TxnDate <= closed)) ||
    !from.Account.Active ||
    from.Account.Id !== source ||
    from.Account.AccountType !== 'Expense' ||
    /payroll|tax|wages|salary|interest|insurance benefits|reconciliation|depreciation|contract labor/i.test(
      from.Account.FullyQualifiedName,
    ) ||
    !to.Account.Active ||
    to.Account.Id !== rule.id ||
    to.Account.AccountType !== 'Expense' ||
    to.Account.FullyQualifiedName !== rule.name
  )
    throw hold()
  const preview = {
    month: input.month,
    account: input.account,
    line: input.line,
    statement: stmt.source_hash,
    posted: row.date,
    merchant: compact(row.name),
    purchase_id: p.Id,
    line_id: p.Line[0].Id,
    version: p.SyncToken,
    date: p.TxnDate,
    cents: -row.cents,
    from: from.Account.FullyQualifiedName,
    from_id: source,
    to: rule.name,
    to_id: rule.id,
    expires,
  }
  const proposal = digest(
    JSON.stringify([actor.user, actor.client, ctx.company, preview, p]),
  )
  const Line = [
    {
      ...p.Line[0],
      AccountBasedExpenseLineDetail: {
        ...detail,
        AccountRef: { value: rule.id },
      },
    },
  ]
  return { preview, proposal, p, Line }
}
export async function previewChange(ctx: Books, actor: Actor, input: Input) {
  const { preview, proposal } = await prepare(
    ctx,
    actor,
    input,
    Math.floor(Date.now() / 1000) + 600,
  )
  return { status: 'preview', ...preview, proposal }
}

export async function applyChange(
  ctx: Books,
  actor: Actor,
  input: z.infer<typeof applyInput>,
) {
  const now = Math.floor(Date.now() / 1000)
  if (input.expires <= now || input.expires > now + 600)
    throw new Error('Preview expired')
  const { preview, proposal, p, Line } = await prepare(
    ctx,
    actor,
    input,
    input.expires,
  )
  if (input.proposal !== proposal || input.expires <= Date.now() / 1000)
    throw new Error('Preview changed or expired')
  const event = async (
    phase: string,
    evidence: typeof preview & { saved_version?: string },
  ) => {
    const { error } = await ctx.db.from('accounting_category_events').insert({
      company: ctx.company,
      proposal,
      phase,
      actor_id: actor.user,
      client_id: actor.client,
      purchase_id: p.Id,
      evidence,
    })
    if (error)
      throw new Error(
        'Category change already attempted or evidence unavailable. Check the audit history.',
      )
  }
  await authorize(ctx, actor, true)
  await event('attempt', preview)
  try {
    await ctx.request(
      '/purchase',
      {
        Id: p.Id,
        SyncToken: p.SyncToken,
        sparse: true,
        PaymentType: p.PaymentType,
        AccountRef: p.AccountRef,
        Line,
      },
      proposal.slice(0, 40),
    )
    const saved = await fetchPurchase(ctx, p.Id)
    if (
      saved.Id !== p.Id ||
      saved.SyncToken === p.SyncToken ||
      saved.TxnDate !== p.TxnDate ||
      saved.TotalAmt !== p.TotalAmt ||
      saved.PaymentType !== p.PaymentType ||
      saved.AccountRef.value !== p.AccountRef.value ||
      saved.Line.length !== 1 ||
      saved.Line[0].Amount !== p.TotalAmt ||
      saved.Line[0].Id !== p.Line[0].Id ||
      !isDeepStrictEqual(p.EntityRef, saved.EntityRef) ||
      saved.Line[0].AccountBasedExpenseLineDetail?.AccountRef.value !==
        preview.to_id
    )
      throw hold()
    await event('verified', { ...preview, saved_version: saved.SyncToken })
    return { status: 'verified', ...preview, saved_version: saved.SyncToken }
  } catch {
    await event('uncertain', preview)
    throw new Error(
      'Write outcome uncertain. Inspect QuickBooks and the audit history before retrying.',
    )
  }
}
