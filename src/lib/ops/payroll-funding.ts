import type { SupabaseClient } from '@supabase/supabase-js'
import type { QBExpenseLine } from '@/lib/quickbooks-expenses'

type Money = number | string

/** Audited components of one existing bank transaction, not a new payroll run.
 * Replacement eligibility is verified per employee/work period when importing
 * provider evidence. Never infer eligibility from another worker's timeclock.
 */
export type PayrollFundingRecord = {
  qb_entity: 'Purchase' | 'Bill'
  qb_transaction_id: string
  check_date: string
  txn_date: string
  expected_total: Money
  expected_sync_token: string
  replaced_wages: Money
  retained_wages: Money
  employer_taxes: Money
  fees: Money
  /** Informational subset of gross wages; never add to the cash total. */
  paid_tips: Money
  marketing_attribution: Money
  source_report: string
  source_reference: string
  period_start: string | null
  period_end: string | null
  evidence: Record<string, unknown>
}

export type PayrollFundingEvidence = {
  transactionKey: string
  sourceReport: string
  sourceReference: string
  basis: 'provider_verified'
  replacedWages: number
  retainedWages: number
  employerTaxes: number
  fees: number
  paidTips: number
  marketingCost: number
  cashTotal: number
}

export type PayrollFundingSummary = {
  replacedWages: number
  retainedWages: number
  employerTaxes: number
  fees: number
  paidTips: number
  marketingCost: number
  matchedCashTotal: number
  unreconciledCashTotal: number
  invalidCashTotal: number
  matchedTransactionKeys: string[]
  issues: string[]
  evidence: PayrollFundingEvidence[]
}

export async function loadPayrollFundingReconciliations(
  db: SupabaseClient,
  start: string,
  end: string,
): Promise<PayrollFundingRecord[]> {
  const { data, error } = await db
    .from('payroll_funding_reconciliations')
    .select('*')
    .gte('txn_date', start)
    .lte('txn_date', end)
    .order('txn_date')
  if (error) throw error
  return (data || []) as PayrollFundingRecord[]
}

const cents = (value: Money) => Math.round(Number(value) * 100)

/** Fail closed if the audited payment changed or is absent from the live books.
 * Amounts are transaction components: net payments and withholding funding may
 * together make gross wages, so a full pay-run gross cannot occur on both rows.
 */
export function reconcilePayrollFunding(
  lines: QBExpenseLine[],
  records: PayrollFundingRecord[],
  window: { start: string; end: string },
): PayrollFundingSummary {
  const evidence: PayrollFundingEvidence[] = []
  const issues: string[] = []
  const seen = new Set<string>()
  for (const row of records) {
    if (row.txn_date < window.start || row.txn_date > window.end) continue
    const key = `${row.qb_entity}:${row.qb_transaction_id}`
    if (seen.has(key)) {
      // The database primary key prevents this; reject duplicate supplied input
      // rather than count a payment twice during an import or offline audit.
      const index = evidence.findIndex((item) => item.transactionKey === key)
      if (index >= 0) evidence.splice(index, 1)
      issues.push(`${key}: duplicate payroll funding evidence.`)
      continue
    }
    seen.add(key)
    const amounts = [
      row.replaced_wages,
      row.retained_wages,
      row.employer_taxes,
      row.fees,
      row.paid_tips,
      row.marketing_attribution,
      row.expected_total,
    ]
    if (
      amounts.some(
        (value) => !Number.isFinite(Number(value)) || Number(value) < 0,
      ) ||
      Number(row.expected_total) <= 0 ||
      amounts
        .slice(0, 4)
        .reduce<number>((sum, value) => sum + cents(value), 0) !==
        cents(row.expected_total) ||
      cents(row.marketing_attribution) >
        cents(row.retained_wages) + cents(row.employer_taxes) ||
      cents(row.paid_tips) >
        cents(row.replaced_wages) + cents(row.retained_wages) ||
      !row.source_report.trim() ||
      !row.source_reference.trim() ||
      !row.expected_sync_token
    ) {
      issues.push(`${key}: payroll funding components or evidence are invalid.`)
      continue
    }
    const transaction = lines.filter(
      (line) =>
        line.entity === row.qb_entity && line.txnId === row.qb_transaction_id,
    )
    if (!transaction.length) {
      issues.push(
        `${key}: audited payroll payment is missing from QuickBooks expenses.`,
      )
      continue
    }
    if (
      transaction.some(
        (line) =>
          line.date !== row.txn_date ||
          line.transactionSyncToken !== row.expected_sync_token ||
          line.transactionTotal == null ||
          cents(line.transactionTotal) !== cents(row.expected_total),
      ) ||
      transaction.reduce((sum, line) => sum + cents(line.amount), 0) !==
        cents(row.expected_total) ||
      new Set(transaction.map((line) => line.lineId || line.key)).size !==
        transaction.length
    ) {
      issues.push(
        `${key}: payroll payment changed; review its date, version and amounts before replacing wages.`,
      )
      continue
    }
    evidence.push({
      transactionKey: key,
      sourceReport: row.source_report,
      sourceReference: row.source_reference,
      basis: 'provider_verified',
      replacedWages: cents(row.replaced_wages) / 100,
      retainedWages: cents(row.retained_wages) / 100,
      employerTaxes: cents(row.employer_taxes) / 100,
      fees: cents(row.fees) / 100,
      paidTips: cents(row.paid_tips) / 100,
      marketingCost: cents(row.marketing_attribution) / 100,
      cashTotal: cents(row.expected_total) / 100,
    })
  }
  const sum = (
    key: keyof Pick<
      PayrollFundingEvidence,
      | 'replacedWages'
      | 'retainedWages'
      | 'employerTaxes'
      | 'fees'
      | 'paidTips'
      | 'marketingCost'
      | 'cashTotal'
    >,
  ) => evidence.reduce((total, item) => total + cents(item[key]), 0) / 100
  const matched = new Set(evidence.map((item) => item.transactionKey))
  const unresolved = new Map<string, number>()
  for (const row of records) {
    const key = `${row.qb_entity}:${row.qb_transaction_id}`
    if (
      row.txn_date < window.start ||
      row.txn_date > window.end ||
      matched.has(key)
    )
      continue
    const amount = Number(row.expected_total)
    if (Number.isFinite(amount) && amount > 0)
      unresolved.set(key, cents(amount))
  }
  const unreconciledCashTotal =
    [...unresolved.values()].reduce((total, amount) => total + amount, 0) / 100
  return {
    replacedWages: sum('replacedWages'),
    retainedWages: sum('retainedWages'),
    employerTaxes: sum('employerTaxes'),
    fees: sum('fees'),
    paidTips: sum('paidTips'),
    marketingCost: sum('marketingCost'),
    matchedCashTotal: sum('cashTotal'),
    unreconciledCashTotal,
    invalidCashTotal: unreconciledCashTotal,
    matchedTransactionKeys: evidence.map((item) => item.transactionKey),
    issues,
    evidence,
  }
}
