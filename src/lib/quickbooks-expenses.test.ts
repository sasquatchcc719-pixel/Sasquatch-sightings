// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  classifyMarketingExpense,
  marketingExpenseLines,
  listExpenseLines,
  type QBExpenseLine,
} from './quickbooks-expenses'

vi.mock('@/lib/quickbooks-auth', () => ({
  getValidQBAccessToken: vi.fn(async () => ({
    accessToken: 'mock-token',
    realmId: 'mock-company',
  })),
}))

afterEach(() => vi.unstubAllGlobals())

function mockLedger(entities: Record<string, unknown[]>) {
  const queries: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const sql = new URL(input).searchParams.get('query') || ''
      queries.push(sql)
      const entity = /from (\w+)/i.exec(sql)?.[1] || ''
      const start = Number(/startposition (\d+)/i.exec(sql)?.[1] || 1)
      return new Response(
        JSON.stringify({
          QueryResponse: {
            [entity]: (entities[entity] || []).slice(start - 1, start + 99),
          },
        }),
        { status: 200 },
      )
    }),
  )
  return queries
}

const accounts = [
  {
    Id: 'expense',
    FullyQualifiedName: 'Office expenses:Software & apps',
    AccountType: 'Expense',
  },
  {
    Id: 'fees',
    FullyQualifiedName: 'Other expenses:Processing fees',
    AccountType: 'Other Expense',
  },
  {
    Id: 'cogs',
    FullyQualifiedName: 'Cost of goods sold:Supplies',
    AccountType: 'Cost of Goods Sold',
  },
  ...[
    'Equity',
    'Long Term Liability',
    'Fixed Asset',
    'Credit Card',
    'Bank',
    'Income',
  ].map((type) => ({
    Id: type,
    FullyQualifiedName: type,
    AccountType: type,
  })),
]

function accountLine(accountId: string, amount: number, extra = {}) {
  return {
    Amount: amount,
    AccountBasedExpenseLineDetail: {
      AccountRef: { value: accountId, name: 'Short name' },
    },
    ...extra,
  }
}

describe('QuickBooks signed expense ledger', () => {
  it('keeps ordinary purchases and bills, reverses purchase credits, and preserves source identity', async () => {
    mockLedger({
      Account: accounts,
      Purchase: [
        {
          Id: 'p',
          TxnDate: '2026-01-03',
          Credit: true,
          SyncToken: '4',
          TotalAmt: 1,
          Line: [
            accountLine('Equity', 10),
            accountLine('expense', 1, { Id: '17' }),
          ],
        },
      ],
      Bill: [
        { Id: 'b', TxnDate: '2026-01-02', Line: [accountLine('cogs', 12)] },
      ],
    })
    expect(await listExpenseLines()).toEqual([
      expect.objectContaining({
        key: 'Purchase:p:1',
        amount: -1,
        lineId: '17',
        transactionSyncToken: '4',
        transactionTotal: 1,
        account: 'Office expenses:Software & apps',
        date: '2026-01-03',
      }),
      expect.objectContaining({
        key: 'Bill:b:0',
        amount: 12,
        account: 'Cost of goods sold:Supplies',
        date: '2026-01-02',
      }),
    ])
  })

  it('reverses expense refunds in deposits and recovers fees deducted from settlement deposits', async () => {
    mockLedger({
      Account: accounts,
      Deposit: [
        {
          Id: 'd',
          TxnDate: '2026-02-01',
          Line: [
            {
              Amount: 100,
              DepositLineDetail: { AccountRef: { value: 'expense' } },
            },
            {
              Amount: -5,
              DepositLineDetail: { AccountRef: { value: 'fees' } },
            },
            {
              Amount: 200,
              DepositLineDetail: { AccountRef: { value: 'Income' } },
            },
          ],
        },
      ],
    })
    const lines = await listExpenseLines()
    expect(lines.map(({ key, amount }) => ({ key, amount }))).toEqual([
      { key: 'Deposit:d:0', amount: -100 },
      { key: 'Deposit:d:1', amount: 5 },
    ])
    expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(-95)
  })

  it('excludes owner draws, loan principal, assets, card payments, bank transfers and income', async () => {
    mockLedger({
      Account: accounts,
      Purchase: [
        {
          Id: 'p',
          TxnDate: '2026-01-01',
          Line: accounts.map((account) => accountLine(account.Id, 10)),
        },
      ],
    })
    expect((await listExpenseLines()).map((line) => line.account)).toEqual([
      'Office expenses:Software & apps',
      'Other expenses:Processing fees',
      'Cost of goods sold:Supplies',
    ])
  })

  it('bounds every transaction query on both ends, including deposits', async () => {
    const queries = mockLedger({ Account: accounts })
    await listExpenseLines({ since: '2026-01-01', until: '2026-12-21' })
    const transactionQueries = queries.filter(
      (sql) => !sql.includes('from Account'),
    )
    expect(transactionQueries).toHaveLength(3)
    for (const sql of transactionQueries) {
      expect(sql).toContain(
        "TxnDate >= '2026-01-01' and TxnDate <= '2026-12-21'",
      )
    }
  })

  it('maps noninventory item expenses through their account and leaves inventory on the balance sheet', async () => {
    mockLedger({
      Account: accounts,
      Item: [
        {
          Id: 'service',
          Type: 'Service',
          ExpenseAccountRef: { value: 'expense' },
        },
        {
          Id: 'supply',
          Type: 'NonInventory',
          ExpenseAccountRef: { value: 'cogs' },
        },
        {
          Id: 'stock',
          Type: 'Inventory',
          ExpenseAccountRef: { value: 'cogs' },
        },
      ],
      Purchase: [
        {
          Id: 'p',
          TxnDate: '2026-01-01',
          Line: ['service', 'supply', 'stock'].map((value) => ({
            Amount: 10,
            ItemBasedExpenseLineDetail: { ItemRef: { value } },
          })),
        },
      ],
    })
    expect(
      (await listExpenseLines()).map(({ key, amount }) => ({ key, amount })),
    ).toEqual([
      { key: 'Purchase:p:0', amount: 10 },
      { key: 'Purchase:p:1', amount: 10 },
    ])
  })

  it('fails explicitly for an unmapped posting instead of silently claiming complete coverage', async () => {
    mockLedger({
      Account: accounts,
      Purchase: [
        { Id: 'p', TxnDate: '2026-01-01', Line: [accountLine('unknown', 10)] },
      ],
    })
    await expect(listExpenseLines()).rejects.toThrow('unmapped account')
    mockLedger({
      Account: accounts,
      Purchase: [
        {
          Id: 'p',
          TxnDate: '2026-01-01',
          Line: [
            {
              Amount: 10,
              ItemBasedExpenseLineDetail: { ItemRef: { value: 'unknown' } },
            },
          ],
        },
      ],
    })
    await expect(listExpenseLines()).rejects.toThrow(
      'unmapped item expense account',
    )
  })

  it('fails explicitly when the page limit would truncate the transaction ledger', async () => {
    mockLedger({
      Account: accounts,
      Purchase: Array.from({ length: 100 }, (_, index) => ({
        Id: String(index),
        TxnDate: '2026-01-01',
        Line: [accountLine('expense', 1)],
      })),
    })
    await expect(listExpenseLines({ maxPages: 1 })).rejects.toThrow(
      'coverage is incomplete',
    )
  })
})

function expense(overrides: Partial<QBExpenseLine>): QBExpenseLine {
  return {
    key: 'Purchase:1:0',
    txnId: '1',
    entity: 'Purchase',
    date: '2026-07-15',
    amount: 100,
    account: 'Office expenses:Software & apps',
    vendor: '',
    memo: '',
    ...overrides,
  }
}

describe('QuickBooks marketing expense classification', () => {
  it('includes every expense QuickBooks posts to a marketing account', () => {
    expect(
      classifyMarketingExpense(
        expense({
          account: 'Advertising & marketing',
          vendor: 'Unrecognized merchant',
        }),
      ),
    ).toBe('Other marketing')
    expect(
      classifyMarketingExpense(
        expense({ account: 'Office expenses:Printing & photocopying' }),
      ),
    ).toBe('Print, mail & signage')
  })

  it('recovers known marketing vendors from the wrong QuickBooks account', () => {
    expect(
      classifyMarketingExpense(
        expense({ account: 'Meals', memo: 'META PLATFORMS charge' }),
      ),
    ).toBe('Facebook / Meta')
    expect(
      classifyMarketingExpense(
        expense({
          vendor: 'Nextdoor',
          account: 'Office expenses:Software & apps',
        }),
      ),
    ).toBe('Nextdoor')
    expect(
      classifyMarketingExpense(expense({ vendor: 'Inkferno Creative' })),
    ).toBe('Vehicle wraps')
  })

  it('uses the most specific category before generic marketing fallbacks', () => {
    expect(
      classifyMarketingExpense(
        expense({
          account: 'Advertising & marketing:Website ads',
          memo: 'GOOGLE ADS',
        }),
      ),
    ).toBe('Google ads')
  })

  it('uses a recognized merchant memo before an incorrect vendor or account label', () => {
    for (const account of [
      'Office expenses:Software & apps',
      'Advertising & marketing',
    ]) {
      expect(
        classifyMarketingExpense(
          expense({
            vendor: 'Facebook',
            account,
            memo: 'Recurring Debit Purchase Clv*vectorizeraivectorizer.aca 11/03 Card 8641',
          }),
        ),
      ).toBe('AI & creative tools')
    }
    expect(
      classifyMarketingExpense(
        expense({
          vendor: 'Facebook',
          account: 'Advertising & marketing',
          memo: 'Debit Purchase -visa Facebk *amen6zrm650-5434800 De 09/02 Card 8641',
        }),
      ),
    ).toBe('Facebook / Meta')
    expect(
      classifyMarketingExpense(
        expense({
          vendor: '',
          account: 'Advertising & marketing',
          memo: 'Facebk *advertising charge',
        }),
      ),
    ).toBe('Facebook / Meta')
  })

  it('recognizes doorhanger printing and distribution labor descriptions', () => {
    expect(
      classifyMarketingExpense(
        expense({
          account: 'Payroll expenses',
          memo: 'Noah doorhanger distribution',
        }),
      ),
    ).toBe('Print, mail & signage')
    expect(
      classifyMarketingExpense(
        expense({ account: 'Supplies', memo: 'Door hangers printing' }),
      ),
    ).toBe('Print, mail & signage')
  })

  it('does not treat unrelated operating expenses as marketing', () => {
    expect(
      classifyMarketingExpense(
        expense({ account: 'Supplies & materials', vendor: 'Jon-Don' }),
      ),
    ).toBeNull()
  })

  it('returns only classified lines and keeps their source identity', () => {
    const rows = marketingExpenseLines([
      expense({ key: 'Purchase:1:0', vendor: 'Nextdoor' }),
      expense({ key: 'Purchase:2:0', vendor: 'Jon-Don' }),
    ])
    expect(rows).toEqual([
      expect.objectContaining({
        key: 'Purchase:1:0',
        channel: 'Nextdoor',
      }),
    ])
  })
})
