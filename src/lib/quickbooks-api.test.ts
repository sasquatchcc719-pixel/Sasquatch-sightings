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
import { createQBInvoice, resyncInvoiceToQuickBooks } from './quickbooks-api'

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

function createdInvoice(body: { PrivateNote: string }) {
  return {
    Id: '7500',
    DocNumber: '7501',
    CustomerRef: customer,
    PrivateNote: body.PrivateNote,
  }
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('QuickBooks invoice creation', () => {
  it('syncs a legacy collision using a QuickBooks-assigned number and keeps the Sightings reference', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method) {
        expect(decodeURIComponent(url)).toContain("CustomerRef = '969'")
        return invoices(oldOwner)
      }

      const body = JSON.parse(String(init.body))
      expect(body).toMatchObject({
        DocNumber: 'AUTO_GENERATE',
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
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('sets Net 45 for a monthly invoice and uses a separate request key', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const decoded = decodeURIComponent(url)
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
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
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

  it('does not link an unrelated invoice named in a duplicate fault', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(invoices())
      .mockResolvedValueOnce(
        response(
          {
            Fault: {
              Error: [
                {
                  Message: 'Duplicate Document Number Error',
                  Detail:
                    'DocNumber=SASQ-19068 is assigned to TxnType=Invoice with TxnId=7428',
                },
              ],
            },
          },
          400,
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(createQBInvoice(params)).rejects.toThrow(
      'Duplicate Document Number',
    )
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
