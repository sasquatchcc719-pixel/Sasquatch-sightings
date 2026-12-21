// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { PayrollFundingSummary } from './payroll-funding'
import {
  businessLaborSummary,
  loadRecordedBusinessLabor,
  type RecordedLaborRow,
} from './business-labor'
vi.mock('./add-on-bonuses', () => ({
  loadAddOnBonuses: vi.fn(async () => ({ rows: [], earnedBonus: 0 })),
}))

const snapshot = {
  windowStart: '2026-10-01',
  windowEnd: '2026-10-07',
  revenue: 4000,
  productiveHours: 40,
  quickbooksCost: 800,
  expenseBreakdown: {
    'Payroll expenses / Wages': 500,
    'Payroll expenses / Workers Comp Insurance': 50,
    'Vehicle expenses / Fuel': 250,
  },
}
const labor: RecordedLaborRow[] = [
  {
    date: '2026-10-07',
    paidHours: 20,
    grossWages: 600,
    extraPay: 20,
    entries: 1,
    issues: [],
  },
]
const funding = (
  overrides: Partial<PayrollFundingSummary> = {},
): PayrollFundingSummary => ({
  replacedWages: 500,
  retainedWages: 0,
  employerTaxes: 0,
  fees: 0,
  paidTips: 0,
  marketingCost: 0,
  matchedCashTotal: 500,
  unreconciledCashTotal: 0,
  invalidCashTotal: 0,
  matchedTransactionKeys: ['Purchase:verified'],
  issues: [],
  evidence: [],
  ...overrides,
})

describe('business payroll reconciliation', () => {
  it('never replaces an entire wage category merely because a clock exists', () => {
    const result = businessLaborSummary(snapshot, labor)
    expect(result.trackedCost).toBe(1420)
    expect(result.replacedBookWages).toBe(0)
    expect(result.unreconciledPayroll).toBe(500)
    expect(result.laborIssues.join(' ')).toContain(
      'Cost/hour and margin are withheld',
    )
  })
  it('replaces verified wages exactly once, retaining insurance and other costs', () => {
    expect(
      businessLaborSummary({ ...snapshot, payrollFunding: funding() }, labor),
    ).toMatchObject({
      recordedLabor: 620,
      recordedPaidHours: 20,
      bookedWages: 500,
      replacedBookWages: 500,
      otherBookCosts: 300,
      trackedCost: 920,
      trackedCostPerHour: 23,
      trackedMarginPct: 77,
      unreconciledPayroll: 0,
    })
  })
  it('retains a worker without local clocks and attributes marketing without adding it twice', () => {
    const result = businessLaborSummary(
      {
        ...snapshot,
        quickbooksCost: 2421,
        expenseBreakdown: {
          'Payroll expenses / Wages': 2003.23,
          'Payroll expenses / Employer taxes': 281.38,
          Other: 136.39,
        },
        payrollFunding: funding({
          replacedWages: 1794.92,
          retainedWages: 208.31,
          employerTaxes: 281.38,
          marketingCost: 137.53,
          matchedCashTotal: 2284.61,
        }),
      },
      labor,
    )
    expect(result.trackedCost).toBe(1246.08)
    expect(result.retainedPaidWages).toBe(208.31)
    expect(result.payrollMarketingCost).toBe(137.53)
    expect(result.employerPayrollTaxes).toBe(281.38)
  })
  it('replaces work-period-covered funding even if its later cash week has no new clock', () => {
    const result = businessLaborSummary(
      { ...snapshot, payrollFunding: funding() },
      [],
    )
    expect(result.trackedCost).toBe(300)
    expect(result.replacedBookWages).toBe(500)
  })
  it('retains wages before coverage and fees instead of treating them as duplicate labor', () => {
    expect(businessLaborSummary(snapshot, []).trackedCost).toBe(800)
    const result = businessLaborSummary(
      {
        ...snapshot,
        payrollFunding: funding({
          replacedWages: 0,
          retainedWages: 500,
          fees: 55,
        }),
      },
      labor,
    )
    expect(result.trackedCost).toBe(1420)
    expect(result.payrollFees).toBe(55)
    expect(result.retainedPaidWages).toBe(500)
  })
  it('withholds invalid funding or stale-source results without deleting the uncertain cost', () => {
    const result = businessLaborSummary(
      {
        ...snapshot,
        payrollFunding: funding({
          replacedWages: 0,
          unreconciledCashTotal: 500,
          issues: ['Source version changed'],
        }),
        payrollIssues: ['Saved P&L needs refresh'],
      },
      labor,
    )
    expect(result.trackedCost).toBe(1420)
    expect(result.unreconciledPayroll).toBe(500)
    expect(result.laborIssues).toContain('Source version changed')
    expect(result.laborIssues).toContain('Saved P&L needs refresh')
  })
  it('counts earned labor without a bank payment and keeps unrelated work dates out', () => {
    const result = businessLaborSummary(
      { ...snapshot, quickbooksCost: 250, expenseBreakdown: { Fuel: 250 } },
      [...labor, { ...labor[0], date: '2026-09-30', grossWages: 999 }],
    )
    expect(result.trackedCost).toBe(870)
    expect(result.recordedLabor).toBe(620)
    expect(result.unreconciledPayroll).toBe(0)
  })
  it('loads closed draft shifts as recorded labor and flags suspicious durations', async () => {
    const from = vi.fn((table: string) => {
      const result = {
        error: null,
        data:
          table === 'ops_timesheet_entries'
            ? [
                {
                  work_date: '2026-10-07',
                  started_at: '2026-10-07T14:44:00Z',
                  ended_at: '2026-10-08T15:37:00Z',
                  payable_minutes: 1493,
                  gross_pay: 622.08,
                  clock_state: 'complete',
                  staff_users: { display_name: 'David' },
                },
              ]
            : [],
      }
      return {
        select: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        lte: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        then: (resolve: (value: typeof result) => unknown) => resolve(result),
      }
    })
    const [row] = await loadRecordedBusinessLabor(
      { from } as never,
      '2026-10-01',
      '2026-10-07',
    )
    expect(row.grossWages).toBe(622.08)
    expect(row.issues[0]).toContain('exceeds 16 hours')
  })
})
