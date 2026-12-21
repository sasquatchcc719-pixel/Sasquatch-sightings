// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import type { QBExpenseLine } from '@/lib/quickbooks-expenses'
import {
  reconcilePayrollFunding,
  type PayrollFundingRecord,
} from './payroll-funding'

const window = { start: '2026-12-10', end: '2026-12-16' }
const payment: PayrollFundingRecord = {
  qb_entity: 'Purchase',
  qb_transaction_id: 'funding-a',
  check_date: '2026-12-15',
  txn_date: '2026-12-13',
  expected_total: 2284.61,
  expected_sync_token: '3',
  replaced_wages: 1883.23,
  retained_wages: 120,
  employer_taxes: 281.38,
  fees: 0,
  paid_tips: 33.4,
  marketing_attribution: 137.53,
  source_report: 'Provider payroll detail',
  source_reference: 'run-a',
  period_start: '2026-11-30',
  period_end: '2026-12-13',
  evidence: {
    employees: ['clock-covered worker', 'untracked marketing worker'],
  },
}
const line = (record = payment): QBExpenseLine => ({
  entity: record.qb_entity,
  txnId: record.qb_transaction_id,
  key: `${record.qb_entity}:${record.qb_transaction_id}:0`,
  lineId: '1',
  date: record.txn_date,
  amount: Number(record.expected_total),
  transactionTotal: Number(record.expected_total),
  transactionSyncToken: record.expected_sync_token,
  account: 'Payroll expenses',
  vendor: '',
  memo: '',
})

describe('audited payroll funding matching', () => {
  it('replaces only covered wages and retains untracked marketing wages and employer tax', () => {
    const result = reconcilePayrollFunding([line()], [payment], window)
    expect(result).toMatchObject({
      replacedWages: 1883.23,
      retainedWages: 120,
      employerTaxes: 281.38,
      marketingCost: 137.53,
      paidTips: 33.4,
      matchedCashTotal: 2284.61,
      unreconciledCashTotal: 0,
      issues: [],
    })
    // Tips and marketing attribution are informational subsets, not extra cash.
    expect(
      result.replacedWages +
        result.retainedWages +
        result.employerTaxes +
        result.fees,
    ).toBeCloseTo(result.matchedCashTotal, 2)
    expect(result.evidence[0].basis).toBe('provider_verified')
  })

  it('combines a manual net paycheck and provider withholding funding without adding withholding twice', () => {
    const common = {
      ...payment,
      txn_date: '2026-11-12',
      check_date: '2026-11-16',
      retained_wages: 0,
      paid_tips: 0,
      marketing_attribution: 0,
    }
    const net = {
      ...common,
      qb_transaction_id: 'manual-net',
      expected_total: 1644.39,
      replaced_wages: 1644.39,
      employer_taxes: 0,
    }
    const taxFunding = {
      ...common,
      qb_transaction_id: 'tax-funding',
      expected_total: 676.13,
      replaced_wages: 399.84,
      employer_taxes: 276.29,
    }
    const result = reconcilePayrollFunding(
      [line(net), line(taxFunding)],
      [net, taxFunding],
      { start: '2026-11-01', end: '2026-11-30' },
    )
    expect(result.replacedWages).toBe(2044.23)
    expect(result.employerTaxes).toBe(276.29)
    expect(result.matchedCashTotal).toBe(2320.52)
    expect(result.issues).toEqual([])
  })

  it('keeps service fees and keys cash matching to bank date instead of provider check date', () => {
    const fee = {
      ...payment,
      qb_transaction_id: 'service-fee',
      expected_total: 55,
      replaced_wages: 0,
      retained_wages: 0,
      employer_taxes: 0,
      fees: 55,
      paid_tips: 0,
      marketing_attribution: 0,
      check_date: '2026-12-20',
    }
    expect(reconcilePayrollFunding([line(fee)], [fee], window)).toMatchObject({
      fees: 55,
      replacedWages: 0,
      matchedCashTotal: 55,
      issues: [],
    })
  })

  it.each([
    ['version', { transactionSyncToken: '4' }],
    ['total', { transactionTotal: 2285 }],
    ['line amount', { amount: 2285 }],
    ['bank date', { date: '2026-12-14' }],
    ['absent version', { transactionSyncToken: undefined }],
  ])('withholds replacement when the source %s changed', (_name, change) => {
    const result = reconcilePayrollFunding(
      [{ ...line(), ...change }],
      [payment],
      window,
    )
    expect(result.replacedWages).toBe(0)
    expect(result.unreconciledCashTotal).toBe(2284.61)
    expect(result.issues[0]).toContain('changed')
  })

  it('flags missing payments, component mismatches and duplicate evidence without double counting', () => {
    expect(reconcilePayrollFunding([], [payment], window).issues[0]).toContain(
      'missing',
    )
    const mismatch = { ...payment, employer_taxes: 300 }
    expect(
      reconcilePayrollFunding([line()], [mismatch], window).replacedWages,
    ).toBe(0)
    const duplicate = reconcilePayrollFunding(
      [line()],
      [payment, payment],
      window,
    )
    expect(duplicate.matchedCashTotal).toBe(0)
    expect(duplicate.unreconciledCashTotal).toBe(2284.61)
    expect(duplicate.issues[0]).toContain('duplicate')
  })
})

describe('payroll funding evidence schema', () => {
  const db = new PGlite()
  beforeAll(async () => {
    await db.exec(
      'create role anon; create role authenticated; create role service_role;',
    )
    await db.exec(
      readFileSync(
        new URL(
          '../../../supabase/migrations/20261221210000_add_payroll_funding_reconciliations.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    )
  })
  afterAll(async () => {
    await db.close()
  })

  const insert = `insert into payroll_funding_reconciliations
    (qb_entity,qb_transaction_id,check_date,txn_date,expected_total,expected_sync_token,replaced_wages,retained_wages,employer_taxes,fees,paid_tips,marketing_attribution,source_report,source_reference,evidence)
    values ('Purchase','test-payment','2026-12-15','2026-12-13',2284.61,'3',1883.23,120,281.38,0,33.40,137.53,'Provider detail','run-a','{}')`

  it('enforces unique payments and component conservation in the database', async () => {
    await db.exec(insert)
    await expect(db.exec(insert)).rejects.toThrow(/duplicate key/)
    await expect(
      db.exec(
        insert
          .replace('test-payment', 'invalid-payment')
          .replace('281.38', '300'),
      ),
    ).rejects.toThrow(/check constraint/)
  })

  it('keeps evidence private to the service role', async () => {
    const result = await db.query<{
      anon_read: boolean
      authenticated_read: boolean
      service_read: boolean
      rls: boolean
    }>(`select
      has_table_privilege('anon','payroll_funding_reconciliations','select') anon_read,
      has_table_privilege('authenticated','payroll_funding_reconciliations','select') authenticated_read,
      has_table_privilege('service_role','payroll_funding_reconciliations','select') service_read,
      relrowsecurity rls from pg_class where relname='payroll_funding_reconciliations'`)
    expect(result.rows[0]).toEqual({
      anon_read: false,
      authenticated_read: false,
      service_read: true,
      rls: true,
    })
  })
})
