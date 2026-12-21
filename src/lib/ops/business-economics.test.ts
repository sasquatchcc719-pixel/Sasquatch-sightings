// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { QBExpenseLine } from '@/lib/quickbooks-expenses'
import type { PayrollFundingRecord } from './payroll-funding'
import { listExpenseLines } from '@/lib/quickbooks-expenses'
import { loadAddOnBonuses } from './add-on-bonuses'
import {
  buildBusinessCostReportCard,
  buildBusinessCostDigest,
  calculateBusinessCostSnapshot,
  latestCompletedWednesday,
  loadBusinessCostSnapshots,
  validatePayrollFundingCoverage,
  weeklyCostWindowsSince,
  yearToDateCostWindow,
} from './business-economics'
import { businessLaborSummary } from './business-labor'
const source = vi.hoisted(() => ({ expenses: [] as QBExpenseLine[] }))
vi.mock('@/lib/quickbooks-expenses', () => ({
  listExpenseLines: vi.fn(async () => source.expenses),
}))
vi.mock('./add-on-bonuses', () => ({
  loadAddOnBonuses: vi.fn(async () => ({ rows: [] })),
}))

describe('business economics', () => {
  it('withholds unreconciled payroll metrics from the digest and report image', () => {
    const raw = calculateBusinessCostSnapshot({
      periodKind: 'weekly',
      window: { start: '2026-12-10', end: '2026-12-16' },
      revenue: 4000,
      productiveHours: 40,
      quickbooksCost: 2500,
      excludedBookkeepingAdjustments: 0,
      ownerFieldHours: 0,
      expenseBreakdown: { 'Payroll expenses': 2300, Fuel: 200 },
    })
    const pending = {
      ...raw,
      ...businessLaborSummary(raw, [
        {
          date: '2026-12-10',
          paidHours: 30,
          grossWages: 750,
          extraPay: 0,
          entries: 1,
          issues: [],
        },
      ]),
    }
    const digest = buildBusinessCostDigest([pending], pending)
    expect(digest).toContain('withheld pending payroll reconciliation')
    expect(digest).not.toContain('Tracked cost/hour: $81.25')
    const report = buildBusinessCostReportCard([pending], pending)
    expect(report?.card.metrics[1].value).toBe('Payroll review')
    expect(report?.card.metrics[2].value).toBe('Pending')
    expect(report?.card.incomeCostSeries).toBeUndefined()
  })
  it('includes earned payroll in reporting and flags unreviewed clocks instead of claiming a settled margin', () => {
    const raw = calculateBusinessCostSnapshot({
      periodKind: 'weekly',
      window: { start: '2026-10-01', end: '2026-10-07' },
      revenue: 1000,
      productiveHours: 10,
      quickbooksCost: 100,
      excludedBookkeepingAdjustments: 0,
      ownerFieldHours: 0,
      expenseBreakdown: { Fuel: 100 },
    })
    const snapshot = {
      ...raw,
      ...businessLaborSummary(raw, [
        {
          date: '2026-10-07',
          paidHours: 20,
          grossWages: 500,
          extraPay: 0,
          entries: 1,
          issues: ['Review Oct 7 shift'],
        },
      ]),
    }
    const digest = buildBusinessCostDigest([snapshot], snapshot)
    expect(digest).toContain('Tracked cost/hour: $60.00')
    expect(digest).toContain('Recorded wages + extras: $500.00')
    expect(digest).toContain('PROVISIONAL — PAYROLL NEEDS REVIEW')
    const report = buildBusinessCostReportCard([snapshot], snapshot)
    expect(report?.card.verdict?.tone).toBe('warn')
    expect(report?.card.incomeCostSeries?.points[0].cost).toBe(60)
  })
  it('builds discrete Thursday-through-Wednesday weeks and a YTD window', () => {
    const now = new Date('2026-09-24T16:00:00Z')
    expect(latestCompletedWednesday(now)).toBe('2026-09-23')
    const windows = weeklyCostWindowsSince('2026-09-10', now)
    expect(windows).toEqual([
      { start: '2026-09-10', end: '2026-09-16' },
      { start: '2026-09-17', end: '2026-09-23' },
    ])
    expect(yearToDateCostWindow(now)).toEqual({
      start: '2026-01-01',
      end: '2026-09-23',
    })
  })

  it('keeps book cost separate and adds only owner field replacement labor', () => {
    const snapshot = calculateBusinessCostSnapshot({
      periodKind: 'weekly',
      window: { start: '2026-09-17', end: '2026-09-23' },
      revenue: 20000,
      productiveHours: 100,
      quickbooksCost: 6000,
      excludedBookkeepingAdjustments: 0,
      ownerFieldHours: 20,
      expenseBreakdown: { Payroll: 3000 },
      capturedAt: '2026-09-24T16:00:00.000Z',
    })

    expect(snapshot.revenuePerHour).toBe(200)
    expect(snapshot.bookCostPerHour).toBe(60)
    expect(snapshot.ownerReplacementCost).toBe(620)
    expect(snapshot.ownerAdjustedCostPerHour).toBe(66.2)
    expect(snapshot.ownerAdjustedCostPct).toBe(33.1)
    expect(snapshot.ownerAdjustedMarginPct).toBe(66.9)
  })

  it('uses only actual QuickBooks costs in the Telegram report', () => {
    const previous = calculateBusinessCostSnapshot({
      periodKind: 'weekly',
      window: { start: '2026-09-10', end: '2026-09-16' },
      revenue: 20000,
      productiveHours: 100,
      quickbooksCost: 5800,
      excludedBookkeepingAdjustments: 0,
      ownerFieldHours: 20,
      expenseBreakdown: {},
    })
    const snapshot = calculateBusinessCostSnapshot({
      periodKind: 'weekly',
      window: { start: '2026-09-17', end: '2026-09-23' },
      revenue: 20000,
      productiveHours: 100,
      quickbooksCost: 6000,
      excludedBookkeepingAdjustments: 0,
      ownerFieldHours: 20,
      expenseBreakdown: {},
    })
    const yearToDate = calculateBusinessCostSnapshot({
      periodKind: 'year_to_date',
      window: { start: '2026-01-01', end: '2026-09-23' },
      revenue: 170000,
      productiveHours: 1000,
      quickbooksCost: 70000,
      excludedBookkeepingAdjustments: 0,
      ownerFieldHours: 300,
      expenseBreakdown: {},
    })
    const digest = buildBusinessCostDigest([previous, snapshot], yearToDate)
    expect(digest).toContain('Weekly Business Cost Report')
    expect(digest).toContain('Work completed: $20000.00 revenue')
    expect(digest).toContain('QuickBooks cost/hour: $60.00')
    expect(digest).toContain('cost/hour +$2.00')
    expect(digest).toContain('2026 YEAR-TO-DATE AVERAGE')
    expect(digest).toContain('QuickBooks cost/hour: $70.00')
    expect(digest).toContain('No owner-labor estimate')
    expect(digest).toContain('owner draws')
    expect(digest).not.toContain('Owner-adjusted')

    const report = buildBusinessCostReportCard([previous, snapshot], yearToDate)
    expect(report?.card.title).toBe('Income vs. cost')
    expect(report?.card.incomeCostSeries?.points).toEqual([
      { label: 'Sep 16', income: 200, cost: 58 },
      { label: 'Sep 23', income: 200, cost: 60 },
    ])
    expect(report?.caption).toContain('Latest margin 70.0%')
    expect(report?.card.footer).not.toContain('$31')
  })
})

describe('live payroll source reconciliation', () => {
  const clock = {
    id: 'clock-a',
    work_date: '2026-10-07',
    staff_user_id: 'worker-a',
    started_at: '2026-10-07T14:00:00Z',
    ended_at: '2026-10-08T00:00:00Z',
    payable_minutes: 600,
    gross_pay: 600,
    clock_state: 'complete',
    staff_users: { display_name: 'Worker' },
  }
  const record: PayrollFundingRecord = {
    qb_entity: 'Purchase',
    qb_transaction_id: 'payment-a',
    check_date: '2026-10-09',
    txn_date: '2026-10-07',
    expected_total: 500,
    expected_sync_token: '1',
    replaced_wages: 500,
    retained_wages: 0,
    employer_taxes: 0,
    fees: 0,
    paid_tips: 0,
    marketing_attribution: 0,
    source_report: 'Provider paystub',
    source_reference: 'run-a',
    period_start: '2026-10-01',
    period_end: '2026-10-07',
    evidence: {
      staff_user_id: 'worker-a',
      local_recorded_earned: 600,
      clock_entry_ids: ['clock-a'],
    },
  }
  const expense: QBExpenseLine = {
    key: 'Purchase:payment-a:0',
    txnId: 'payment-a',
    entity: 'Purchase',
    lineId: '1',
    date: '2026-10-07',
    amount: 500,
    transactionTotal: 500,
    transactionSyncToken: '1',
    account: 'Payroll expenses:Wages',
    vendor: '',
    memo: '',
  }
  const snapshot = calculateBusinessCostSnapshot({
    periodKind: 'weekly',
    window: { start: '2026-10-01', end: '2026-10-07' },
    revenue: 4000,
    productiveHours: 40,
    quickbooksCost: 800,
    excludedBookkeepingAdjustments: 0,
    ownerFieldHours: 0,
    expenseBreakdown: { 'Payroll expenses / Wages': 500, Fuel: 300 },
  })
  function database(overrides: Record<string, unknown[]> = {}) {
    const rows: Record<string, unknown[]> = {
      business_cost_snapshots: [
        {
          ...snapshot,
          period_kind: 'weekly',
          window_start: snapshot.windowStart,
          window_end: snapshot.windowEnd,
          captured_at: snapshot.capturedAt,
          productive_hours: 40,
          quickbooks_cost: 800,
          expense_breakdown: snapshot.expenseBreakdown,
        },
      ],
      ops_timesheet_entries: [clock],
      ops_after_hours_premiums: [],
      payroll_funding_reconciliations: [record],
      ...overrides,
    }
    return {
      from: vi.fn((table: string) => {
        const predicates: Array<(row: Record<string, unknown>) => boolean> = []
        const query = {
          select: () => query,
          order: () => query,
          limit: () => query,
          gte: () => query,
          lte: () => query,
          in: () => query,
          eq: (key: string, value: unknown) => {
            if (key === 'staff_user_id')
              predicates.push((row) => row[key] === value)
            return query
          },
          then: (resolve: (value: unknown) => unknown) =>
            resolve({
              error: null,
              data: (rows[table] || []).filter((row) =>
                predicates.every((test) =>
                  test(row as Record<string, unknown>),
                ),
              ),
            }),
        }
        return query
      }),
    } as never
  }

  it('fetches live expenses once and applies only matched source-backed replacement', async () => {
    source.expenses = [expense]
    vi.mocked(listExpenseLines).mockClear()
    const [result] = await loadBusinessCostSnapshots(database(), 'weekly')
    expect(listExpenseLines).toHaveBeenCalledTimes(1)
    expect(result.replacedBookWages).toBe(500)
    expect(result.trackedCost).toBe(900)
    expect(result.unreconciledPayroll).toBe(0)
  })
  it('withholds stale saved P&L totals and changed clock evidence', async () => {
    source.expenses = [{ ...expense, amount: 550, transactionTotal: 550 }]
    const [stale] = await loadBusinessCostSnapshots(database(), 'weekly')
    expect(stale.unreconciledPayroll).toBeGreaterThan(0)
    expect(stale.laborIssues?.join(' ')).toContain('Refresh its cash P&L')
    source.expenses = [expense]
    const [changed] = await loadBusinessCostSnapshots(
      database({ ops_timesheet_entries: [{ ...clock, gross_pay: 500 }] }),
      'weekly',
    )
    expect(changed.replacedBookWages).toBe(0)
    expect(changed.unreconciledPayroll).toBe(500)
    expect(changed.laborIssues?.join(' ')).toContain(
      'timesheets or earned extras changed',
    )
  })
  it('checks staff-specific coverage, rejecting a different worker or changed clock IDs', async () => {
    const wrongWorker = await validatePayrollFundingCoverage(
      database({
        ops_timesheet_entries: [{ ...clock, staff_user_id: 'worker-b' }],
      }),
      [record],
    )
    expect(wrongWorker.has('Purchase:payment-a')).toBe(true)
    const changedIds = await validatePayrollFundingCoverage(
      database({
        ops_timesheet_entries: [{ ...clock, id: 'replacement-clock' }],
      }),
      [record],
    )
    expect(changedIds.has('Purchase:payment-a')).toBe(true)
  })
  it('applies one run-level wage cap across a manual check and withholding funding', async () => {
    const second = { ...record, qb_transaction_id: 'withholding-payment' }
    const issues = await validatePayrollFundingCoverage(database(), [
      record,
      second,
    ])
    // Both $500 transactions balance alone, but together exceed $600 earned.
    expect(issues.has('Purchase:payment-a')).toBe(true)
    expect(issues.has('Purchase:withholding-payment')).toBe(true)
    const valid = await validatePayrollFundingCoverage(database(), [
      { ...record, replaced_wages: 400 },
      { ...second, replaced_wages: 200 },
    ])
    expect(valid.size).toBe(0)
  })
  it('rejects replacement above provider gross and inconsistent periods for the same worker/check', async () => {
    const aboveProvider = await validatePayrollFundingCoverage(database(), [
      { ...record, evidence: { ...record.evidence, provider_gross: 450 } },
    ])
    expect(aboveProvider.has('Purchase:payment-a')).toBe(true)
    const inconsistent = await validatePayrollFundingCoverage(database(), [
      { ...record, replaced_wages: 300 },
      {
        ...record,
        qb_transaction_id: 'other-payment',
        replaced_wages: 200,
        period_end: '2026-10-08',
      },
    ])
    expect(inconsistent.has('Purchase:payment-a')).toBe(true)
    expect(inconsistent.has('Purchase:other-payment')).toBe(true)
  })
  it('invalidates coverage when earned bonuses change while clock IDs and gross wages stay the same', async () => {
    vi.mocked(loadAddOnBonuses).mockResolvedValueOnce({
      rows: [
        { status: 'earned', appointmentDate: '2026-10-07', bonusAmount: 20 },
      ],
    } as never)
    const issues = await validatePayrollFundingCoverage(database(), [record])
    expect(issues.has('Purchase:payment-a')).toBe(true)
    expect(loadAddOnBonuses).toHaveBeenLastCalledWith(expect.anything(), {
      startDate: '2026-10-01',
      endDate: '2026-10-07',
      staffUserId: 'worker-a',
    })
  })
  it('does not flag a real negative payroll refund as new unverified wages', async () => {
    source.expenses = [
      {
        ...expense,
        entity: 'Deposit',
        txnId: 'refund',
        key: 'Deposit:refund:0',
        amount: -20.22,
        transactionTotal: -20.22,
        account: 'Payroll expenses',
      },
    ]
    const [result] = await loadBusinessCostSnapshots(
      database({
        payroll_funding_reconciliations: [],
        business_cost_snapshots: [
          {
            period_kind: 'weekly',
            window_start: '2026-10-01',
            window_end: '2026-10-07',
            productive_hours: 40,
            quickbooks_cost: -20.22,
            expense_breakdown: { 'Payroll expenses': -20.22 },
          },
        ],
      }),
      'weekly',
    )
    expect(result.unreconciledPayroll).toBe(0)
    expect(result.trackedCost).toBe(579.78)
  })
})
