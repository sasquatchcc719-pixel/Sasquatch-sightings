// @vitest-environment node
import { expect, it, vi, beforeEach } from 'vitest'
import { accountingTools, runAccountingTool } from './tools'
import { connection, type Books } from './books'
const f = vi.hoisted(() => ({
  rpc: vi.fn(),
  request: vi.fn(),
  insert: vi.fn(),
  load: vi.fn(),
}))
vi.mock('./books', async (init) => ({
  ...(await init<typeof import('./books')>()),
  connection: vi.fn(),
  loadMonth: f.load,
}))
const user = 'ab023a45-12c5-4455-857a-054b439609cf',
  client = 'ab023a45-12c5-4455-857a-054b439609ca'
const args = { account: 'checking', month: '2026-02', line: 1 }
const p = {
  Id: '20',
  SyncToken: '0',
  TotalAmt: 1.23,
  TxnDate: '2026-02-02',
  PaymentType: 'Cash',
  AccountRef: { value: '136' },
  CurrencyRef: { value: 'USD' },
  Line: [
    {
      Id: '1',
      DetailType: 'AccountBasedExpenseLineDetail',
      Amount: 1.23,
      Description: 'Google Ads',
      AccountBasedExpenseLineDetail: { AccountRef: { value: '107' } },
    },
  ],
}
const run = (i: number, body: unknown) =>
  runAccountingTool(accountingTools[i], body, user, client)
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(connection).mockResolvedValue({
    company: 'test',
    request: f.request,
    db: { rpc: f.rpc, from: () => ({ insert: f.insert }) },
  } as unknown as Books)
  f.rpc.mockResolvedValue({ data: true })
  f.insert.mockResolvedValue({ error: null })
  f.load.mockResolvedValue({
    stmt: { source_hash: 'a'.repeat(64) },
    summary: { continuity: 'agrees' },
    rows: [
      {
        name: 'Google ADS',
        date: '2026-02-02',
        status: 'same_day',
        cents: -123,
        line: 1,
        candidates: [
          { kind: 'Expense', id: '20', date: '2026-02-02', cents: -123 },
        ],
      },
    ],
  })
  let saved = false
  f.request.mockImplementation(async (path, body) => {
    if (path === '/purchase/20')
      return {
        Purchase: !saved
          ? p
          : {
              ...p,
              SyncToken: '1',
              Line: [
                {
                  ...p.Line[0],
                  AccountBasedExpenseLineDetail: {
                    AccountRef: { value: '29' },
                  },
                },
              ],
            },
      }
    if (path === '/preferences')
      return { Preferences: { AccountingInfoPrefs: {} } }
    if (path === '/purchase' && body) {
      saved = true
      return {}
    }
    if (path.startsWith('/account/'))
      return {
        Account: {
          Active: true,
          Id: path.slice(9),
          AccountType: 'Expense',
          FullyQualifiedName: path.endsWith('/29')
            ? 'Advertising & marketing'
            : 'Software',
        },
      }
    throw new Error('Unexpected operation')
  })
})
const writes = () => f.request.mock.calls.filter((c) => c[1])
it('requires a separate authorization tied to the actual client and owner', async () => {
  f.rpc.mockResolvedValue({ data: false })
  await expect(
    run(0, { account: 'checking', month: '2026-02' }),
  ).rejects.toThrow(/permission/)
  await expect(run(1, args)).rejects.toThrow(/permission/)
  expect(f.rpc).toHaveBeenLastCalledWith('can_review_books', {
    p_user: user,
    p_client: client,
    p_company: 'test',
    p_edit: true,
  })
  expect(f.request).not.toHaveBeenCalled()
  expect(f.load).not.toHaveBeenCalled()
})
it('limits writes to a version-bound category and stores before and verified evidence', async () => {
  const preview = (await run(1, args)) as { proposal: string; expires: number }
  expect(writes()).toHaveLength(0)
  const result = await run(2, {
    ...args,
    proposal: preview.proposal,
    expires: preview.expires,
  })
  expect(result.status).toBe('verified')
  expect(writes()).toEqual([
    [
      '/purchase',
      {
        Id: '20',
        SyncToken: '0',
        sparse: true,
        PaymentType: 'Cash',
        AccountRef: p.AccountRef,
        Line: [
          {
            ...p.Line[0],
            AccountBasedExpenseLineDetail: { AccountRef: { value: '29' } },
          },
        ],
      },
      preview.proposal.slice(0, 40),
    ],
  ])
  expect(f.insert.mock.calls.map((c) => c[0].phase)).toEqual([
    'attempt',
    'verified',
  ])
})
it('rejects stale proposals and fails closed if the audit insert fails or the grant is revoked', async () => {
  const { proposal, expires } = (await run(1, args)) as {
    proposal: string
    expires: number
  }
  await expect(
    run(2, { ...args, proposal: '1'.repeat(64), expires }),
  ).rejects.toThrow(/changed/)
  f.insert.mockResolvedValueOnce({ error: {} })
  await expect(run(2, { ...args, proposal, expires })).rejects.toThrow(
    /evidence/,
  )
  f.rpc
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ data: false })
  await expect(run(2, { ...args, proposal, expires })).rejects.toThrow(
    /permission/,
  )
  expect(writes()).toHaveLength(0)
})
