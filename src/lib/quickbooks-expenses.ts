/**
 * Read the expense side of QuickBooks.
 *
 * The existing QuickBooks integration only ever writes Invoices. The OAuth scope
 * already granted (`com.intuit.quickbooks.accounting`) also covers Purchase,
 * Bill, Vendor and Account, so spend is readable with no new consent.
 *
 * Everything here is read-only.
 *
 * Why it scans rather than filters by account: the same vendor's spend routinely
 * lands in several accounts (Facebook spans four, including Meals), and roughly
 * 40% of expense lines carry no payee at all — the merchant name only appears in
 * the bank memo. An account-scoped or vendor-scoped query under-reports badly.
 */

import { getValidQBAccessToken } from '@/lib/quickbooks-auth'

const BASE = 'https://quickbooks.api.intuit.com/v3/company'

export type QBExpenseLine = {
  /** `${entity}:${txnId}:${lineIndex}` — stable enough to link a campaign cost to. */
  key: string
  txnId: string
  entity: 'Purchase' | 'Bill' | 'Deposit'
  date: string
  amount: number
  account: string
  vendor: string
  memo: string
  /** Source metadata for verifying a saved attribution against a later read. */
  readonly lineId?: string
  readonly transactionSyncToken?: string
  readonly transactionTotal?: number
}

export const MARKETING_SPEND_CHANNELS = [
  'Vehicle wraps',
  'Google ads',
  'Nextdoor',
  'Facebook / Meta',
  'Print, mail & signage',
  'Directories & marketplaces',
  'Website & marketing software',
  'AI & creative tools',
  'Other marketing',
] as const

export type MarketingSpendChannel = (typeof MARKETING_SPEND_CHANNELS)[number]

export type QBMarketingExpenseLine = QBExpenseLine & {
  channel: MarketingSpendChannel
}

const CHANNEL_PATTERNS: Array<{
  channel: Exclude<MarketingSpendChannel, 'Other marketing'>
  pattern: RegExp
}> = [
  {
    channel: 'Vehicle wraps',
    pattern: /inkferno|vehicle\s*wrap|car\s*wrap|truck\s*wrap|\bwraps?\b/i,
  },
  {
    channel: 'Google ads',
    pattern:
      /google\s*ads|google\*ads|adwords|local\s*service|localservice|google.*guarantee|\blsa\b/i,
  },
  { channel: 'Nextdoor', pattern: /nextdoor/i },
  {
    channel: 'Facebook / Meta',
    pattern: /facebook|facebk|meta\s*plat|fb\.me/i,
  },
  {
    channel: 'Print, mail & signage',
    pattern:
      /door\s*hangers?|nextdayflyer|next\s*day\s*flyer|vistaprint|printing|print\s*for|sticker|logo&team|tagstand|\bnfc\b|signage|postal\s*service|\busps\b|postage|stamps\.com/i,
  },
  {
    channel: 'Directories & marketplaces',
    pattern:
      /yelp|tiktok|angi|home\s*advisor|homeadvisor|thumbtack|411for|the411|craigslist|yellow\s*pages|manta|alignable/i,
  },
  {
    channel: 'AI & creative tools',
    pattern:
      /cursor|anthropic|claude|openai|leonardo\.ai|midjourney|elevenlabs|higgsfield|vectorizer\.?ai/i,
  },
  {
    channel: 'Website & marketing software',
    pattern:
      /vercel|netlify|godaddy|namecheap|squarespace|wix|hostinger|supabase/i,
  },
]

function isQuickBooksMarketingAccount(account: string): boolean {
  return (
    /(^|:)advertising\s*&\s*marketing(?::|$)/i.test(account) ||
    /(^|:)(listing fees|social media|website ads|printing\s*&\s*photocopying)$/i.test(
      account,
    )
  )
}

/**
 * Decide whether one QuickBooks expense line belongs in the marketing ledger.
 *
 * QuickBooks' own marketing/printing accounts are authoritative. Known vendors
 * are also included across other accounts because real charges are sometimes
 * booked under Software, Meals, or bank-fee categories. Unknown lines outside
 * those two signals stay out instead of silently treating every expense as
 * marketing.
 */
export function classifyMarketingExpense(
  line: Pick<QBExpenseLine, 'account' | 'vendor' | 'memo'>,
): MarketingSpendChannel | null {
  const text = `${line.vendor} ${line.memo} ${line.account}`
  // The bank merchant description can correct a mislabeled QBO payee, such as
  // Vectorizer.ai charges saved with Facebook as their vendor.
  const matched =
    CHANNEL_PATTERNS.find(({ pattern }) => pattern.test(line.memo)) ||
    CHANNEL_PATTERNS.find(({ pattern }) => pattern.test(text))
  if (matched) return matched.channel
  return isQuickBooksMarketingAccount(line.account) ? 'Other marketing' : null
}

export function marketingExpenseLines(
  lines: QBExpenseLine[],
): QBMarketingExpenseLine[] {
  return lines.flatMap((line) => {
    const channel = classifyMarketingExpense(line)
    return channel ? [{ ...line, channel }] : []
  })
}

async function qbQuery(realmId: string, token: string, sql: string) {
  const url = `${BASE}/${realmId}/query?query=${encodeURIComponent(sql)}&minorversion=75`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  })
  const text = await res.text()
  if (!res.ok)
    throw new Error(`QuickBooks ${res.status}: ${text.slice(0, 300)}`)
  return JSON.parse(text).QueryResponse ?? {}
}

/**
 * Signed P&L-account postings, newest first, using transaction dates.
 * Bills retain their bill date; this is not a cash-basis allocation of unpaid
 * bills. Cash P&L reports remain authoritative for cash-period totals.
 * Deposits include both expense refunds and fees deducted from settlements.
 *
 * `since` trims the scan; omit it and the whole ledger is read (~3,300 lines,
 * a few seconds). Do NOT add `orderby TxnDate desc` with a page cap — an earlier
 * version did and silently truncated before reaching 2025, under-reporting
 * Nextdoor by $468.
 */
export async function listExpenseLines(options?: {
  since?: string
  until?: string
  maxPages?: number
}): Promise<QBExpenseLine[]> {
  const auth = await getValidQBAccessToken()
  if (!auth) {
    throw new Error(
      'QuickBooks is not connected — reconnect it in admin settings before reading expenses.',
    )
  }
  const { accessToken, realmId } = auth
  const since = options?.since
  const maxPages = options?.maxPages ?? 40
  const accounts = new Map<
    string,
    { FullyQualifiedName?: string; AccountType?: string }
  >()
  for (let page = 0; page < maxPages; page++) {
    const batch =
      (
        await qbQuery(
          realmId,
          accessToken,
          `select * from Account where Active in (true, false) startposition ${page * 100 + 1} maxresults 100`,
        )
      ).Account ?? []
    for (const account of batch) accounts.set(String(account.Id), account)
    if (batch.length < 100) break
    if (page + 1 === maxPages)
      throw new Error(
        'QuickBooks accounts exceed the page limit; expense coverage is incomplete.',
      )
  }
  let items:
    | Map<string, { Type?: string; ExpenseAccountRef?: { value: string } }>
    | undefined

  const out: QBExpenseLine[] = []

  for (const entity of ['Purchase', 'Bill', 'Deposit'] as const) {
    for (let page = 0; page < maxPages; page++) {
      const start = page * 100 + 1
      const filters = [
        since && `TxnDate >= '${since}'`,
        options?.until && `TxnDate <= '${options.until}'`,
      ].filter(Boolean)
      const where = filters.length ? ` where ${filters.join(' and ')}` : ''
      const batch =
        (
          await qbQuery(
            realmId,
            accessToken,
            `select * from ${entity}${where} startposition ${start} maxresults 100`,
          )
        )[entity] ?? []
      if (!batch.length) break

      for (const t of batch) {
        const vendor = t.EntityRef?.name || t.VendorRef?.name || ''
        const lines = (t.Line ?? []) as Array<Record<string, any>>
        for (const [i, line] of lines.entries()) {
          let acct =
            line.AccountBasedExpenseLineDetail?.AccountRef ||
            line.DepositLineDetail?.AccountRef
          const itemRef = line.ItemBasedExpenseLineDetail?.ItemRef
          if (!acct && itemRef) {
            if (!items) {
              items = new Map()
              for (let itemPage = 0; itemPage < maxPages; itemPage++) {
                const batch =
                  (
                    await qbQuery(
                      realmId,
                      accessToken,
                      `select * from Item where Active in (true, false) startposition ${itemPage * 100 + 1} maxresults 100`,
                    )
                  ).Item ?? []
                for (const item of batch) items.set(String(item.Id), item)
                if (batch.length < 100) break
                if (itemPage + 1 === maxPages)
                  throw new Error(
                    'QuickBooks items exceed the page limit; expense coverage is incomplete.',
                  )
              }
            }
            const item = items.get(String(itemRef.value))
            // Inventory purchases are balance-sheet inventory, not COGS yet.
            if (item?.Type === 'Inventory') continue
            acct = item?.ExpenseAccountRef
            if (!acct)
              throw new Error(
                `QuickBooks ${entity}:${t.Id}:${i} has an unmapped item expense account.`,
              )
          }
          if (!acct) continue
          const account = accounts.get(String(acct.value))
          if (!account)
            throw new Error(
              `QuickBooks ${entity}:${t.Id}:${i} has an unmapped account.`,
            )
          if (
            !['Expense', 'Other Expense', 'Cost of Goods Sold'].includes(
              account.AccountType || '',
            )
          )
            continue
          out.push({
            key: `${entity}:${t.Id}:${i}`,
            txnId: String(t.Id),
            entity,
            date: t.TxnDate,
            amount:
              Number(line.Amount || 0) *
              (entity === 'Deposit' || (entity === 'Purchase' && t.Credit)
                ? -1
                : 1),
            account: String(account.FullyQualifiedName || acct.name || ''),
            vendor,
            memo: String(line.Description || t.PrivateNote || ''),
            ...(line.Id != null ? { lineId: String(line.Id) } : {}),
            ...(t.SyncToken != null
              ? { transactionSyncToken: String(t.SyncToken) }
              : {}),
            ...(t.TotalAmt != null
              ? { transactionTotal: Number(t.TotalAmt) }
              : {}),
          })
        }
      }
      if (batch.length < 100) break
      if (page + 1 === maxPages)
        throw new Error(
          `QuickBooks ${entity} exceeds the page limit; expense coverage is incomplete.`,
        )
    }
  }

  out.sort((a, b) => b.date.localeCompare(a.date))
  return out
}

/**
 * Free-text search across vendor, memo and account.
 *
 * Memo matters most: it is the only place the merchant appears on the ~40% of
 * lines with no payee, and it is how the door-hanger print cost was found.
 */
export function searchExpenseLines(
  lines: QBExpenseLine[],
  query: string,
  limit = 50,
): QBExpenseLine[] {
  const q = query.trim().toLowerCase()
  if (!q) return lines.slice(0, limit)
  const terms = q.split(/\s+/)
  return lines
    .filter((l) => {
      const hay = `${l.vendor} ${l.memo} ${l.account} ${l.amount}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
    .slice(0, limit)
}
