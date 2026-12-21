// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  BusinessEconomicsChart,
  filterBusinessCostSnapshots,
  type BusinessCostSnapshot,
} from './BusinessEconomicsChart'

function snapshot(windowEnd: string): BusinessCostSnapshot {
  return {
    periodKind: 'weekly',
    windowStart: windowEnd,
    windowEnd,
    capturedAt: `${windowEnd}T12:00:00Z`,
    revenue: 1000,
    productiveHours: 10,
    quickbooksCost: 400,
    excludedBookkeepingAdjustments: 0,
    revenuePerHour: 100,
    bookCostPerHour: 40,
    bookCostPct: 40,
    expenseBreakdown: {},
  }
}

describe('business economics chart ranges', () => {
  it('does not display a double-counted cost or margin for unreconciled payroll', () => {
    const pending = {
      ...snapshot('2026-12-16'),
      trackedCostPerHour: 99,
      trackedCostPct: 83.1,
      unreconciledPayroll: 2339.61,
      laborIssues: ['Payroll funding needs its wage/tax breakdown.'],
    }
    const html = renderToStaticMarkup(
      <BusinessEconomicsChart
        weeklySnapshots={[pending]}
        yearToDate={pending}
      />,
    )
    expect(html).toContain('Payroll review')
    expect(html).toContain('Pending payroll review')
    expect(html).not.toContain('$99')
    expect(html).not.toContain('16.9%')
    expect(html).not.toContain('83.1%')
  })
  it('shows the verified wage replacement and retained payroll components', () => {
    const verified = {
      ...snapshot('2026-12-16'),
      replacedBookWages: 1800,
      bookedWages: 2000,
      retainedBookWages: 200,
      verifiedPayrollCash: 2300,
      retainedPaidWages: 200,
      employerPayrollTaxes: 250,
      payrollFees: 50,
      payrollMarketingCost: 137.53,
      unreconciledPayroll: 0,
    }
    const html = renderToStaticMarkup(
      <BusinessEconomicsChart weeklySnapshots={[verified]} yearToDate={null} />,
    )
    expect(html).toContain('Verified SurePayroll funding')
    expect(html).toContain('$1,800')
    expect(html).toContain('$200')
    expect(html).toContain('doorhanger distribution')
    expect(html).toContain('intentionally')
    expect(html).not.toContain('Pending payroll review')
  })
  const snapshots = [
    snapshot('2025-12-31'),
    snapshot('2026-01-07'),
    snapshot('2026-06-24'),
    snapshot('2026-07-01'),
    snapshot('2026-08-26'),
    snapshot('2026-09-02'),
    snapshot('2026-09-23'),
  ]

  it('shows only the trailing 30 or 90 days when selected', () => {
    expect(
      filterBusinessCostSnapshots(snapshots, '30d').map(
        (item) => item.windowEnd,
      ),
    ).toEqual(['2026-08-26', '2026-09-02', '2026-09-23'])
    expect(
      filterBusinessCostSnapshots(snapshots, '90d').map(
        (item) => item.windowEnd,
      ),
    ).toEqual(['2026-07-01', '2026-08-26', '2026-09-02', '2026-09-23'])
  })

  it('keeps the calendar-year view inside the latest reading year', () => {
    expect(
      filterBusinessCostSnapshots(snapshots, 'year').map(
        (item) => item.windowEnd,
      ),
    ).toEqual([
      '2026-01-07',
      '2026-06-24',
      '2026-07-01',
      '2026-08-26',
      '2026-09-02',
      '2026-09-23',
    ])
  })
})
