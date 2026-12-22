// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  statement,
  register,
  money,
  compact,
  suggest,
  type Report,
} from './review'
import { category, checkedLine, previewInput, applyInput } from './categories'
const start = '2026-01-01',
  end = '2026-01-31'
const entry = { name: 'shop', cents: -1234, date: start }
const fixture = {
  account: 'checking',
  starts: start,
  ends: end,
  source_hash: 'a'.repeat(64),
  opening_cents: 2000,
  closing_cents: 766,
  lines: [{ ...entry, page: 1 }],
}
const cols = (values: string[]) => ({
  ColData: values.map((value, i) => ({
    value,
    id: i === 1 ? '501' : undefined,
  })),
})
const report: Report = {
  Header: {
    ReportName: 'GeneralLedger',
    ReportBasis: 'Accrual',
    Currency: 'USD',
    StartPeriod: start,
    EndPeriod: end,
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
        Header: { ColData: [{ id: '33', value: 'account' }] },
        Rows: {
          Row: [
            cols(['Beginning Balance', '', '', '', '', '', '', '5']),
            cols([
              start,
              'Expense',
              '',
              'shop',
              '',
              'Supplies',
              '12.34',
              '17.34',
            ]),
            cols([
              end,
              'Credit Card Payment',
              '',
              '',
              '',
              'Checking',
              '-10',
              '7.34',
            ]),
          ],
        },
        Summary: cols(['', '', '', '', '', '', '2.34', '']),
      },
    ],
  },
}
describe('statement review', () => {
  it('checks exact cents and cycle boundaries', () => {
    expect(statement.parse(fixture)).toEqual(fixture)
    expect(() => statement.parse({ ...fixture, closing_cents: 767 })).toThrow()
    expect(() =>
      statement.parse({ ...fixture, starts: '2026-01-02' }),
    ).toThrow()
    expect(money('-.06')).toBe(-6)
    expect(() => money('12.345')).toThrow()
    expect(compact('Transfer Withdrawal 06/24 2222')).toBe(
      'Transfer Withdrawal XX/XX 2222',
    )
    expect(compact('Transfer 1234-5678-9012')).not.toContain('5678')
  })
  it('converts card debt once, keeping both sides of payments', () => {
    const card = register(report, '33', true, start, end)
    expect(card.opening).toBe(-500)
    expect(card.entries.map((e) => e.cents)).toEqual([-1234, 1000])
    expect(card.closing).toBe(-734)
    expect(register(report, '33', false, start, end).closing).toBe(734)
  })
  it('rejects truncated, mismapped or inconsistent registers', () => {
    expect(() => register(report, '88', true, start, end)).toThrow()
    expect(() => register(report, '33', true, start, '2026-01-30')).toThrow()
    const partial = structuredClone(report)
    partial.Rows.Row[0].Rows!.Row.pop()
    expect(() => register(partial, '33', true, start, end)).toThrow()
    const broken = structuredClone(report)
    broken.Rows.Row[0].Rows!.Row[1].ColData![7].value = '1'
    expect(() => register(broken, '33', false, start, end)).toThrow()
  })
  it('preserves ambiguous duplicate lines and equal totals with opposite signs', () => {
    expect(suggest([entry, entry], [entry]).rows.map((r) => r.status)).toEqual([
      'ambiguous',
      'ambiguous',
    ])
    expect(suggest([entry], [entry, entry]).unpaired).toEqual([0, 1])
    expect(suggest([entry], [{ ...entry, cents: 1234 }]).rows[0].status).toBe(
      'unmatched',
    )
    expect(
      suggest([entry], [{ ...entry, date: '2025-12-30' }]).rows[0].status,
    ).toBe('date_shift')
    expect(
      suggest([entry], [{ ...entry, date: '2025-12-01' }]).rows[0].status,
    ).toBe('unmatched')
  })
  it('accepts only defined merchant rules and no user-specified write fields', () => {
    expect(category('Google *Ads123456')?.id).toBe('29')
    expect(category('Google Cloud')).toBeUndefined()
    expect(category('Higgsfield')).not.toBe(category('Vectorizer.ai'))
    expect(category('Higgsfield Vectorizer.ai')).toBeUndefined()
    expect(category('FRGN TRANS FEE-HIGGSFIELD')).toBeUndefined()
    expect(category('Excellent Supply')?.id).toBe('109')
    expect(category('Higgsfield Google Ads')).toBeUndefined()
    expect(() =>
      previewInput.parse({
        account: 'checking',
        month: '2026-01',
        line: 1,
        amount: 100,
      }),
    ).toThrow()
    expect(() =>
      applyInput.parse({
        account: 'checking',
        month: '2026-01',
        line: 1,
        proposal: 'a'.repeat(64),
        expires: 1234,
        destination: '55',
      }),
    ).toThrow()
  })
  it('holds split purchases, credits, billable items, altered amounts and wrong accounts', () => {
    const purchase = {
      Id: '5',
      SyncToken: '0',
      TxnDate: start,
      PaymentType: 'Cash',
      TotalAmt: 12.34,
      AccountRef: { value: '136' },
      CurrencyRef: { value: 'USD' },
      Line: [
        {
          Id: '1',
          Amount: 12.34,
          DetailType: 'AccountBasedExpenseLineDetail',
          Description: 'Google Ads',
          AccountBasedExpenseLineDetail: { AccountRef: { value: '107' } },
        },
      ],
    }
    const test = (p: typeof purchase) =>
      checkedLine(p, { id: '5', date: start, cents: -1234 }, '136', '29')
    expect(test(purchase).AccountRef.value).toBe('107')
    for (const patch of [
      { Credit: true },
      { TotalAmt: 1 },
      { AccountRef: { value: '4' } },
      { Line: [...purchase.Line, ...purchase.Line] },
      { LinkedTxn: [{}] },
      {
        Line: [
          {
            ...purchase.Line[0],
            AccountBasedExpenseLineDetail: {
              AccountRef: { value: '107' },
              BillableStatus: 'Billable',
            },
          },
        ],
      },
    ])
      expect(() => test({ ...purchase, ...patch })).toThrow()
  })
})

it('disambiguates weekly transfers only with the opposite business statement and the correct contra account', () => {
  const bank = [4, 11].map((d) => ({
    date: '2026-11-' + String(d).padStart(2, '0'),
    name: 'Funds Transfer-credit 1111',
    cents: 45000,
  }))
  const other = bank.map((b) => ({
    ...b,
    cents: -45000,
    name: 'Funds Transfer-debit 2222',
  }))
  const books = bank.map((b, i) => ({
    ...b,
    id: String(i + 1),
    date: i ? '2026-11-10' : '2026-11-03',
    category: 'Business checking',
    kind: 'Expense',
    name: 'Funds Transfer-debit 2222',
  }))
  const options = { account: 'savings' as const, other }
  expect(suggest(bank, books, options).rows.map((r) => r.status)).toEqual([
    'paired_transfer',
    'paired_transfer',
  ])
  const renamed = books.map((b) => ({
    ...b,
    category: 'U.S. Bank Checking 1236 (Debit 8641)',
  }))
  expect(suggest(bank, renamed, options).rows[0].status).toBe('paired_transfer')
  const legacy = renamed.map((b) => ({ ...b, categoryId: '153' }))
  expect(suggest(bank, legacy, options).rows[0].status).toBe('transfer_review')
  expect(suggest(bank, books, { ...options, other: [] }).rows[0].status).toBe(
    'transfer_review',
  )
  expect(
    suggest(
      bank,
      books.map((b) => ({ ...b, category: 'Owner draws' })),
      options,
    ).rows[0].status,
  ).toBe('transfer_review')
  expect(suggest(bank, [...books, books[0]], options).rows[0].status).toBe(
    'transfer_review',
  )
  expect(
    suggest(bank, books, { ...options, other: [...other, other[0]] }).rows[0]
      .status,
  ).toBe('transfer_review')
  expect(
    suggest(
      other,
      books.map((b) => ({
        ...b,
        cents: -45000,
        category: 'U.S. Bank Tax Savings 2222',
      })),
      { account: 'checking', other: bank },
    ).rows[0].status,
  ).toBe('paired_transfer')
})

// QuickBooks can auto-add a mobile check to Sales before matching the payment.
describe('mobile check income', () => {
  const checking = { account: 'checking' as const, other: [] }
  const check = {
    date: '2026-07-27',
    name: 'MOBILE CHECK DEPOSIT',
    cents: 36400,
  }
  const sales = {
    ...check,
    kind: 'Deposit',
    category: 'Sales',
    name: 'Mobile Check Deposit',
  }
  const paid = {
    ...check,
    kind: 'Payment',
    category: 'Accounts Receivable (A/R)',
    name: 'Customer',
  }
  it('holds a direct Sales deposit even before the payment arrives', () => {
    const result = suggest([check], [sales], checking)
    expect(result.rows[0].status).toBe('check_sales_review')
    expect(result.unpaired).toEqual([0])
  })
  it('checks mobile deposits across month-end without linking an unrelated bank row', () => {
    const mobile = { ...sales, name: 'Mobile Deposit', date: '2026-07-31' }
    const bank = { ...check, date: '2026-08-01' }
    const late = { ...paid, date: '2026-08-09' }
    const review = suggest([bank], [mobile, late], checking)
    expect(review.rows[0]).toMatchObject({
      status: 'check_sales_review',
      ids: [0],
    })
    const square = suggest([{ ...bank, name: 'Square' }], [mobile], checking)
    expect(square.unpaired).toEqual([0])
    expect(square.rows[0].status).toBe('ambiguous')
  })
  it('holds all three July duplicates and releases the original payments after correction', () => {
    const bank = [25500, 36400, 44800].map((cents) => ({ ...check, cents }))
    const payments = bank.map(({ cents }) => ({
      ...paid,
      cents,
      date: '2026-07-24',
    }))
    const deposits = bank.map(({ cents }) => ({
      ...sales,
      cents,
      date: '2026-07-25',
    }))
    const review = suggest(bank, [...payments, ...deposits], checking)
    expect(review.rows.map((r) => r.status)).toEqual(
      Array(3).fill('possible_duplicate_income'),
    )
    expect(review.unpaired).toHaveLength(6)
    expect(suggest(bank, payments, checking).unpaired).toEqual([])
  })
  it('keeps an equal Square settlement ambiguous and never treats two payments alone as duplicate revenue', () => {
    const square = { ...check, name: 'Square', date: '2026-07-30' }
    const other = { ...paid, name: 'Other customer', date: '2026-07-29' }
    expect(
      suggest([check, square], [sales, paid, other], checking).rows.map(
        (r) => r.status,
      ),
    ).toEqual(['possible_duplicate_income', 'ambiguous'])
    expect(
      suggest([check, square], [paid, other], checking).rows.map(
        (r) => r.status,
      ),
    ).toEqual(['ambiguous', 'ambiguous'])
  })
  it('does not label clearing accounts, unrelated deposits or savings as duplicate income', () => {
    for (const b of [
      { ...sales, category: 'Returned check clearing' },
      { ...sales, name: 'Other income' },
    ])
      expect(suggest([check], [b, paid], checking).rows[0].status).toBe(
        'ambiguous',
      )
    expect(
      suggest([check], [sales], { account: 'savings', other: [] }).rows[0]
        .status,
    ).toBe('same_day')
  })
})
