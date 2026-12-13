import { describe, expect, it } from 'vitest'
import {
  filterDirectoryCustomers,
  latestCustomerService,
  readCustomerDirectoryPages,
} from './customer-directory-history'
import type { CustomerSmsStatus } from './customer-sms-status'

const today = '2026-12-12'

describe('customer service history', () => {
  it('keeps the latest completed service and labels older invoice-only records', () => {
    const current = latestCustomerService(
      [
        { customerId: 'returned', date: '2026-09-02' },
        { customerId: 'returned', date: '2026-09-01' },
        { customerId: 'future', date: '2026-12-20' },
      ],
      [
        { customerId: 'returned', date: '2024-10-01' },
        { customerId: 'historical', date: '2021-10-04' },
      ],
      [
        { customerId: 'historical', date: '2023-05-08' },
        { customerId: 'invoice-only', date: '2022-06-14' },
        { customerId: 'invoice-only', date: '2022-06-27' },
      ],
      today,
    )
    expect(Object.fromEntries(current)).toEqual({
      returned: { source: 'operations', date: '2026-09-02' },
      historical: { source: 'housecall_pro', date: '2021-10-04' },
      'invoice-only': { source: 'quickbooks', date: '2022-06-27' },
    })
  })

  it('combines an inclusive date cutoff and status across the catalog before paging', () => {
    const customers = [
      ...Array.from({ length: 600 }, (_, i) => ({ id: String(i) })),
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
      { id: 'd' },
    ]
    const lastService = latestCustomerService(
      [
        { customerId: 'a', date: '2024-04-05' },
        { customerId: 'c', date: '2023-07-01' },
      ],
      [{ customerId: 'b', date: '2021-10-04' }],
      [],
      today,
    )
    const statuses = new Map<string, CustomerSmsStatus>([
      ['a', 'opted_in'],
      ['b', 'opted_in'],
      ['c', 'opted_out'],
      ['d', 'opted_in'],
    ])
    expect(
      filterDirectoryCustomers(customers, {
        smsStatus: 'opted_in',
        statuses,
        through: '2024-04-05',
        oldestFirst: true,
        lastService,
      }),
    ).toEqual([{ id: 'b' }, { id: 'a' }])
    expect(
      filterDirectoryCustomers(customers.slice(-4), {
        smsStatus: null,
        statuses,
        through: '',
        oldestFirst: true,
        lastService,
      }).map(({ id }) => id),
    ).toEqual(['b', 'c', 'a', 'd'])
  })

  it('reads additional catalog pages before returning matches', async () => {
    const catalog = Array.from({ length: 835 }, (_, i) => ({ id: i }))
    const all = await readCustomerDirectoryPages(async (from, to) => ({
      data: catalog.slice(from, to + 1),
      error: null,
    }))
    expect(all).toEqual(catalog)
  })
})
