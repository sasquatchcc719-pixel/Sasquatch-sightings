// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { readBooks, type Books } from './books'

it('reports a paid Square invoice linked to a void by ID only in checking exceptions', async () => {
  const rows = [
    { invoice_number: 12, quickbooks_invoice_id: '31' },
    { invoice_number: 13, quickbooks_invoice_id: '32' },
    { invoice_number: 14, quickbooks_invoice_id: '33' },
  ]
  const query = {
    select: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn(async () => ({ data: rows })),
  }
  const statements = {
    ...query,
    eq: vi.fn().mockReturnThis(),
    order: vi.fn(async () => ({ data: [] })),
  }
  const db = {
    from: vi.fn((table: string) =>
      table === 'accounting_statements' ? statements : query,
    ),
  }
  const request = vi.fn(async (path: string) => {
    if (path.startsWith('/query?'))
      return {
        QueryResponse: {
          Invoice: [
            { Id: '32', DocNumber: '12', TotalAmt: 105, Balance: 0 },
            { Id: '33', TotalAmt: 0, Balance: 0 },
            { Id: '31', DocNumber: '13', TotalAmt: 0, PrivateNote: 'Voided' },
          ],
        },
      }
    return {
      Header: {
        ReportName: 'GeneralLedger',
        ReportBasis: 'Accrual',
        Currency: 'USD',
        StartPeriod: '2026-08-25',
        EndPeriod: '2026-09-30',
      },
      Columns: {
        Column:
          'tx_date,txn_type,doc_num,name,memo,split_acc,subt_nat_amount,rbal_nat_amount'
            .split(',')
            .map((Value) => ({ MetaData: [{ Name: 'ColKey', Value }] })),
      },
      Rows: {
        Row: [
          {
            Header: { ColData: [{ id: '136' }] },
            Summary: { ColData: Array(7).fill({ value: '0' }) },
          },
        ],
      },
    }
  })
  const ctx = { db, request } as unknown as Books
  const input = { account: 'checking', month: '2026-09', offset: 0 } as const
  const result = await readBooks(ctx, { ...input, section: 'exceptions' })
  expect(result.rows).toEqual([
    {
      source: 'sightings',
      status: 'voided_invoice_link',
      invoice_number: 12,
      quickbooks_invoice_id: '31',
    },
  ])
  expect(query.or).toHaveBeenCalledWith(
    'payment_method.is.null,payment_method.neq.cash',
  )
  expect(query.in).toHaveBeenCalledWith(
    'status',
    expect.arrayContaining(['paid']),
  )
  expect(query.gte).toHaveBeenCalledWith(
    'ops_appointments.appointment_date',
    '2026-09-01',
  )
  expect(query.lte).toHaveBeenCalledWith(
    'ops_appointments.appointment_date',
    '2026-09-30',
  )
  expect(request.mock.calls.every((call) => call.length === 1)).toBe(true)
  await readBooks(ctx, { ...input, section: 'register' })
  expect(query.range).toHaveBeenCalledTimes(1)
})
