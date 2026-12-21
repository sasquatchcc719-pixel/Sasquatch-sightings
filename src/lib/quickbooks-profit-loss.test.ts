// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  parseProfitAndLossCost,
  type QbReportRow,
} from './quickbooks-profit-loss'

const section = (
  label: string,
  total: number,
  children: QbReportRow[] = [],
): QbReportRow => ({
  Header: { ColData: [{ value: label }] },
  Summary: { ColData: [{ value: `Total ${label}` }, { value: `${total}` }] },
  Rows: { Row: children },
})

describe('parseProfitAndLossCost', () => {
  it('retains direct parent-account postings alongside subaccounts', () => {
    const payroll = section('Payroll expenses', 1830.76, [
      section('Workers Comp Insurance', 150.37),
    ])
    payroll.Header!.ColData!.push({ value: '1680.39' })
    const meals = section('Meals', 367.07, [section('Meals with clients', 330)])
    meals.Header!.ColData!.push({ value: '37.07' })
    const result = parseProfitAndLossCost([
      section('Expenses', 2197.83, [payroll, meals]),
    ])

    expect(result.expenseBreakdown).toEqual({
      'Payroll expenses': 1680.39,
      'Payroll expenses / Workers Comp Insurance': 150.37,
      Meals: 37.07,
      'Meals / Meals with clients': 330,
    })
    expect(
      Object.values(result.expenseBreakdown).reduce((sum, n) => sum + n, 0),
    ).toBeCloseTo(result.operatingCost, 2)
  })

  it('separates wages from recruiting and workers comp so payroll is not counted twice', () => {
    const result = parseProfitAndLossCost([
      section('Expenses', 900, [
        section('Payroll expenses', 700, [
          section('Wages', 500),
          section('Workers Comp Insurance', 150),
          section('Recruiting', 50),
        ]),
        section('Supplies', 200),
      ]),
    ])
    expect(result.expenseBreakdown).toEqual({
      'Payroll expenses / Wages': 500,
      'Payroll expenses / Workers Comp Insurance': 150,
      'Payroll expenses / Recruiting': 50,
      Supplies: 200,
    })
    expect(
      Object.values(result.expenseBreakdown).reduce((sum, n) => sum + n, 0),
    ).toBe(900)
  })
  it('uses only P&L cost sections and removes reconciliation discrepancies', () => {
    const result = parseProfitAndLossCost([
      section('Income', 50000),
      section('Cost of Goods Sold', 1000, [section('Materials', 1000)]),
      section('Expenses', 12000, [
        section('Payroll expenses', 8000),
        section('Advertising & marketing', 4000),
      ]),
      section('Other Expenses', 2800, [
        section('Vehicle expenses', 3000),
        section('Reconciliation Discrepancies', -200),
      ]),
      section('Net Income', 34200),
    ])

    expect(result).toEqual({
      costOfGoodsSold: 1000,
      operatingExpenses: 12000,
      otherExpenses: 2800,
      reconciliationDiscrepancies: -200,
      operatingCost: 16000,
      expenseBreakdown: {
        Materials: 1000,
        'Payroll expenses': 8000,
        'Advertising & marketing': 4000,
        'Vehicle expenses': 3000,
        'Reconciliation Discrepancies': -200,
      },
    })
  })
})
