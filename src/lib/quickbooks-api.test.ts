// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/quickbooks-auth', () => ({
  getValidQBAccessToken: vi.fn(async () => ({
    accessToken: 'access-token',
    realmId: 'realm-id',
  })),
  getQBConnectionStatus: vi.fn(async () => ({
    connected: true,
    sync_enabled: true,
  })),
}))

vi.mock('@/supabase/server', () => ({
  createAdminClient: vi.fn(),
}))

import { createAdminClient } from '@/supabase/server'
import {
  createQBInvoice,
  queryPaidQBInvoiceTotals,
  getQBInvoicePaymentLink,
  reconcileStaleQuickBooksInvoiceLink,
  resyncInvoiceToQuickBooks,
} from './quickbooks-api'

const params = {
  invoiceId: 'sightings-invoice',
  invoiceNumber: 19068,
  createKey: null,
  qbCustomerId: '969',
  serviceDate: '2026-12-10',
  lineItems: [
    {
      description: '',
      quantity: 1,
      unit_price: 176,
      line_total: 176,
    },
  ],
}
const customer = { value: params.qbCustomerId }
const legacyNumber = 'SASQ-19068'
const oldOwner = {
  Id: '7428',
  DocNumber: legacyNumber,
  CustomerRef: { value: '960' },
}

function response(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function invoices(...rows: unknown[]): Response {
  return response({ QueryResponse: { Invoice: rows } })
}

function numberingPreferences(custom: boolean): Response {
  return response({
    Preferences: { SalesFormsPrefs: { CustomTxnNumbers: custom } },
  })
}

function createdInvoice(body: { DocNumber?: string; PrivateNote: string }) {
  return {
    Id: '7500',
    DocNumber: body.DocNumber || '7501',
    CustomerRef: customer,
    PrivateNote: body.PrivateNote,
  }
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('linked QuickBooks invoices', () => {
  const db = { from: vi.fn() }
  const check = () =>
    reconcileStaleQuickBooksInvoiceLink(
      db as unknown as ReturnType<typeof createAdminClient>,
      params.invoiceId,
      '123',
    )

  it('holds a successful lookup of a void for review without clearing the link or retrying', async () => {
    const fetchMock = vi.fn(async () =>
      response({
        Invoice: {
          Id: '123',
          TotalAmt: 0,
          PrivateNote: 'Voided',
          InvoiceLink: 'stale',
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(check()).rejects.toThrow(
      /invoice needs reconciliation.*123.*voided/,
    )
    expect(db.from).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await expect(getQBInvoicePaymentLink('123')).resolves.toBeNull()
  })

  it.each([
    { Id: '123', TotalAmt: 0, Balance: 0 },
    { Id: '123', TotalAmt: 105, Balance: 0, PrivateNote: 'Voided' },
  ])('preserves valid zero balances', async (Invoice) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ Invoice })),
    )
    await expect(check()).resolves.toBeNull()
    expect(db.from).not.toHaveBeenCalled()
  })

  it('refuses an unrelated record even when the request succeeded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ Invoice: { Id: '456' } })),
    )
    await expect(check()).rejects.toThrow(/invoice needs reconciliation/)
    expect(db.from).not.toHaveBeenCalled()
  })
})

describe('QuickBooks invoice creation', () => {
  it('syncs a legacy collision with a stable custom number and keeps the Sightings reference', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/preferences?')) return numberingPreferences(true)
      if (!init?.method) {
        expect(decodeURIComponent(url)).toContain("CustomerRef = '969'")
        return invoices(oldOwner)
      }

      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({
        DocNumber: expect.stringMatching(/^SQ-[A-F0-9]{17}S$/),
        PrivateNote:
          'Sightings invoice #19068\nSightings sync key: si-i-sightings-invoice',
      })
      expect(new URL(url).searchParams.get('requestid')).toBe(
        'si-i-sightings-invoice',
      )
      return response({ Invoice: createdInvoice(body) })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).resolves.toBe('7500')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('sets Net 45 for a monthly invoice and uses a separate request key', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const decoded = decodeURIComponent(url)
      if (url.includes('/preferences?')) return numberingPreferences(false)
      if (decoded.includes('SELECT * FROM Invoice')) return invoices()
      if (decoded.includes("SELECT * FROM Term WHERE Name = 'Net 45'")) {
        return response({
          QueryResponse: {
            Term: [{ Id: '6', Name: 'Net 45', DueDays: 45, Active: true }],
          },
        })
      }

      const body = JSON.parse(String(init?.body))
      expect(new URL(url).searchParams.get('requestid')).toBe('si-b-batch-key')
      expect(body).not.toHaveProperty('DocNumber')
      expect(body).toMatchObject({
        TxnDate: '2026-09-15',
        DueDate: '2026-10-30',
        SalesTermRef: { value: '6', name: 'Net 45' },
      })
      return response({ Invoice: createdInvoice(body) })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      createQBInvoice({
        ...params,
        batch: true,
        createKey: 'batch-key',
        serviceDate: '2026-09-15',
        paymentTermsDays: 45,
      }),
    ).resolves.toBe('7500')
  })

  it('recovers an invoice from its private marker after the create response is lost', async () => {
    let saved: ReturnType<typeof createdInvoice> | undefined
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/preferences?')) return numberingPreferences(true)
      if (!init?.method) return saved ? invoices(saved) : invoices()
      saved = createdInvoice(JSON.parse(String(init.body)))
      throw new Error('Connection reset')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).rejects.toThrow('Connection reset')
    await expect(
      createQBInvoice({ ...params, serviceDate: '2026-12-11' }),
    ).resolves.toBe('7500')
    expect(
      fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST'),
    ).toHaveLength(1)
  })

  it('reuses the same idempotency key across concurrent workers', async () => {
    let saved: ReturnType<typeof createdInvoice> | undefined
    const createKeys = new Set<string>()
    const writes: string[] = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/preferences?')) return numberingPreferences(true)
      if (!init?.method) return saved ? invoices(saved) : invoices()
      const key = new URL(url).searchParams.get('requestid')!
      if (createKeys.has(key)) {
        return response(
          { Fault: { Error: [{ Message: 'Duplicate Request ID' }] } },
          400,
        )
      }
      createKeys.add(key)
      writes.push(key)
      saved = createdInvoice(JSON.parse(String(init.body)))
      return response({ Invoice: saved })
    })
    vi.stubGlobal('fetch', fetchMock)

    const input = { ...params, createKey: 'stable-key' }
    await expect(
      Promise.all([createQBInvoice(input), createQBInvoice(input)]),
    ).resolves.toEqual(['7500', '7500'])
    expect(
      fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST'),
    ).toHaveLength(2)
    expect(writes).toEqual(['si-i-stable-key'])
  })

  it('switches to a deterministic alternate only after confirming another invoice owns the number', async () => {
    const posted: Array<{ docNumber: string; requestId: string | null }> = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/preferences?')) return numberingPreferences(true)
      const decoded = decodeURIComponent(url)
      if (decoded.includes('WHERE CustomerRef')) return invoices()
      if (decoded.includes('WHERE DocNumber')) {
        expect(decoded).toContain(posted[0].docNumber)
        return invoices({ ...oldOwner, DocNumber: posted[0].docNumber })
      }
      const body = JSON.parse(String(init?.body))
      posted.push({
        docNumber: body.DocNumber,
        requestId: new URL(url).searchParams.get('requestid'),
      })
      if (posted.length === 1) {
        return response(
          {
            Fault: {
              Error: [
                {
                  Message: 'Duplicate Document Number Error',
                  Detail: `DocNumber=${body.DocNumber} is assigned to TxnType=Invoice with TxnId=7428`,
                },
              ],
            },
          },
          400,
        )
      }
      return response({ Invoice: createdInvoice(body) })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).resolves.toBe('7500')
    expect(posted.map((x) => x.requestId)).toEqual([
      'si-i-sightings-invoice',
      'si-i-sightings-invoice-1',
    ])
    expect(posted[0].docNumber).not.toBe(posted[1].docNumber)
  })

  it('waits if a duplicate fault cannot be corroborated by a QuickBooks read', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(invoices())
      .mockResolvedValueOnce(numberingPreferences(true))
      .mockResolvedValueOnce(
        response(
          {
            Fault: {
              Error: [
                {
                  Message: 'Duplicate Document Number Error',
                  Detail: 'QuickBooks named TxnId=7428 in the error',
                },
              ],
            },
          },
          400,
        ),
      )
      .mockResolvedValueOnce(invoices())
      .mockResolvedValueOnce(invoices())
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).rejects.toThrow(
      'awaiting confirmation',
    )
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('flags an unlinked legacy invoice for the same customer without creating a duplicate', async () => {
    const fetchMock = vi.fn(async () =>
      invoices({
        Id: '7428',
        DocNumber: legacyNumber,
        CustomerRef: customer,
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).rejects.toThrow(
      'needs reconciliation',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('waits when the ownership lookup fails', async () => {
    const fetchMock = vi.fn(async () => response({}, 503))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).rejects.toThrow(
      'identity lookup failed',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('QuickBooks invoice edits', () => {
  function mockInvoiceForEdit() {
    const records = {
      ops_invoices: {
        id: params.invoiceId,
        appointment_id: 'appointment',
        status: 'ready',
        payment_method: null,
        quickbooks_invoice_id: '7500',
        ops_invoice_line_items: params.lineItems,
      },
      ops_appointments: {
        appointment_date: params.serviceDate,
        customer_id: 'customer',
      },
      ops_customers: { quickbooks_customer_id: params.qbCustomerId },
    }
    vi.mocked(createAdminClient).mockReturnValue({
      from(table: keyof typeof records) {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: async () => ({ data: records[table], error: null }),
        }
      },
    } as unknown as ReturnType<typeof createAdminClient>)
  }

  it('updates the linked open invoice in place without changing its number or note', async () => {
    mockInvoiceForEdit()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method) {
        expect(url).toContain('/invoice/7500')
        return response({
          Invoice: {
            Id: '7500',
            CustomerRef: customer,
            SyncToken: '3',
            TotalAmt: 175,
            Balance: 175,
          },
        })
      }
      expect(url).not.toContain('operation=void')
      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({
        Id: '7500',
        SyncToken: '3',
        sparse: true,
        Line: [{ Amount: 176 }],
      })
      expect(body).not.toHaveProperty('DocNumber')
      expect(body).not.toHaveProperty('PrivateNote')
      return response({ Invoice: { Id: '7500' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    await resyncInvoiceToQuickBooks(params.invoiceId)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('leaves an invoice with a QuickBooks payment alone even if it is unpaid locally', async () => {
    mockInvoiceForEdit()
    const fetchMock = vi.fn(async () =>
      response({
        Invoice: {
          Id: '7500',
          CustomerRef: customer,
          SyncToken: '3',
          TotalAmt: 175,
          Balance: 25,
        },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await resyncInvoiceToQuickBooks(params.invoiceId)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('QuickBooks invoice payment confirmation', () => {
  it('returns fully paid totals only when QuickBooks links a payment', async () => {
    const payment = { TxnType: 'Payment', TxnId: '200' }
    const fetchMock = vi.fn(async () =>
      invoices(
        { Id: '1', TotalAmt: 496, Balance: 0, LinkedTxn: [payment] },
        { Id: '2', TotalAmt: 905.6, Balance: 5, LinkedTxn: [payment] },
        {
          Id: '3',
          TotalAmt: 120,
          Balance: 0,
          LinkedTxn: [{ TxnType: 'CreditMemo', TxnId: '201' }],
        },
        { Id: '4', TotalAmt: 0, Balance: 0, LinkedTxn: [payment] },
        {
          Id: '5',
          TotalAmt: 80,
          Balance: 0,
          LinkedTxn: [payment],
          CurrencyRef: { value: 'CAD' },
        },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      queryPaidQBInvoiceTotals(['1', '2', '3', '4', '5', '1']),
    ).resolves.toEqual(new Map([['1', 49600]]))
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(
        encodeURIComponent("Id IN ('1','2','3','4','5')"),
      ),
      expect.objectContaining({ cache: 'no-store' }),
    )
  })

  it('surfaces provider failures for the next scheduled retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({}, 503)),
    )
    await expect(queryPaidQBInvoiceTotals(['1'])).rejects.toThrow('HTTP 503')
  })
})
