// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  assertAccess: vi.fn(),
  db: vi.fn(),
  resyncInvoice: vi.fn(),
  queryPaidQBInvoiceTotals: vi.fn(),
  syncAppointment: vi.fn(),
  ensureInvoiceSync: vi.fn(),
  excludeCashInvoice: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.db }))
vi.mock('@/lib/ops/tech-job-access', () => ({
  assertTechInvoiceAccess: mocks.assertAccess,
}))
vi.mock('@/lib/quickbooks-api', () => ({
  voidQBInvoice: vi.fn(),
  excludeCashInvoiceFromQuickBooks: mocks.excludeCashInvoice,
  resyncInvoiceToQuickBooks: mocks.resyncInvoice,
  queryPaidQBInvoiceTotals: mocks.queryPaidQBInvoiceTotals,
  syncAppointmentToQuickBooks: mocks.syncAppointment,
}))
vi.mock('@/lib/ops/pdf/generate', () => ({ generateInvoicePDF: vi.fn() }))
vi.mock('@/lib/ops/quickbooks-sync-jobs', () => ({
  ensureInvoiceQuickBooksSyncJob: mocks.ensureInvoiceSync,
}))
vi.mock('@/lib/server/lead-sources', () => ({
  leadSourceUpdatePayload: vi.fn(),
  normalizeLeadSourceForWrite: vi.fn(),
}))
vi.mock('@/lib/blacklist', () => ({ isBlacklisted: vi.fn() }))
vi.mock('@/lib/ops/load-payment-texts', () => ({
  loadInvoicePaymentTexts: vi.fn(),
}))
vi.mock('@/lib/ops/invoice-loading', () => ({
  settleOptionalInvoiceLookup: vi.fn(),
}))

import { PATCH } from './route'

const context = { params: Promise.resolve({ id: 'invoice-a' }) }

type CurrentInvoice = {
  id: string
  appointment_id: string | null
  status: string
  payment_status: string
  payment_method: string | null
  quickbooks_invoice_id: string | null
  discount_amount: number
  discount_metadata: Record<string, unknown>
  percentage_discount_amount: number
  percentage_discount_label: string | null
  percentage_discount_percent: number
  percentage_discount_scope: string | null
  minimum_charge_adjustment: number
  tax_amount: number
  ops_invoice_line_items: unknown[]
}

let queriedSubtotal: number
let current: CurrentInvoice
let promo: Record<string, unknown>
let invoiceUpdate: Record<string, unknown> | null
let rpcCalls: Array<{ name: string; args: unknown }>
let reportingUpdates: Array<{ table: string; payload: Record<string, unknown> }>
let lineWrites: Array<{
  table: string
  id: string | null
  payload: Record<string, unknown>
}>

beforeEach(() => {
  vi.clearAllMocks()
  mocks.access.mockResolvedValue({ id: 'owner-a', role: 'owner' })
  mocks.assertAccess.mockResolvedValue(undefined)
  mocks.excludeCashInvoice.mockResolvedValue(true)
  queriedSubtotal = 566
  mocks.syncAppointment.mockResolvedValue(undefined)
  invoiceUpdate = null
  rpcCalls = []
  reportingUpdates = []
  lineWrites = []
  current = {
    id: 'invoice-a',
    appointment_id: null,
    status: 'draft',
    payment_status: 'unpaid',
    payment_method: null,
    quickbooks_invoice_id: null,
    discount_amount: 0,
    discount_metadata: {},
    percentage_discount_amount: 0,
    percentage_discount_label: null,
    percentage_discount_percent: 0,
    percentage_discount_scope: null,
    minimum_charge_adjustment: 0,
    tax_amount: 0,
    ops_invoice_line_items: [],
  }
  promo = {
    id: 'promo-a',
    code: 'PARTNER10',
    discount_type: 'percent',
    discount_amount: 10,
    active: true,
    expires_at: null,
    max_uses: null,
    use_count: 0,
  }

  mocks.db.mockReturnValue({
    from: (table: string) => {
      let updatePayload: Record<string, unknown> | null = null
      let lineWrite: (typeof lineWrites)[number] | undefined
      const builder = {
        select: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        eq: vi.fn((key: string, value: string) => {
          if (key === 'id' && lineWrite) lineWrite.id = value
          return builder
        }),
        update: vi.fn((payload: Record<string, unknown>) => {
          updatePayload = payload
          if (
            ['ops_invoice_line_items', 'ops_appointment_line_items'].includes(
              table,
            )
          ) {
            lineWrite = { table, id: null, payload }
            lineWrites.push(lineWrite)
          }
          if (table === 'ops_invoices') invoiceUpdate = payload
          if (['jobs', 'revenue_entries', 'ops_appointments'].includes(table))
            reportingUpdates.push({ table, payload })
          return builder
        }),
        single: vi.fn(async () => {
          if (table === 'ops_invoices' && updatePayload) {
            return { data: { ...current, ...updatePayload }, error: null }
          }
          return { data: current, error: null }
        }),
        maybeSingle: vi.fn(async () => ({ data: promo, error: null })),
        then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
          Promise.resolve({
            data:
              table === 'ops_invoice_line_items'
                ? [{ line_total: queriedSubtotal }]
                : table === 'service_catalog_items'
                  ? [
                      {
                        id: 'carpet',
                        name: 'Carpet',
                        category: 'Carpet Cleaning',
                        slug: 'carpet',
                        is_active: true,
                      },
                    ]
                  : [],
            error: null,
          }).then(resolve),
      }
      return builder
    },
    rpc: vi.fn(async (name: string, args: unknown) => {
      rpcCalls.push({ name, args })
      return { error: null }
    }),
  })
})

async function patchInvoice(body: Record<string, unknown>) {
  return PATCH(
    new NextRequest('https://example.com/api/admin/ops/invoices/invoice-a', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    context,
  )
}

describe('private job field notes', () => {
  const original = {
    note: 'Saved observation',
    updated_at: '2026-12-03T12:00:00.000Z',
  }

  function mockNoteSave(saved: typeof original | null) {
    const noteQuery = {
      update: vi.fn().mockReturnThis(),
      upsert: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi
        .fn()
        .mockResolvedValueOnce({ data: saved, error: null })
        .mockResolvedValue({ data: original, error: null }),
    }
    const invoiceQuery = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { appointment_id: 'appointment-a' },
        error: null,
      }),
    }
    const from = vi.fn((table: string) => {
      if (table === 'ops_invoices') return invoiceQuery
      if (table === 'ops_job_field_notes') return noteQuery
      throw new Error(`Unexpected table: ${table}`)
    })
    mocks.db.mockReturnValue({ from })
    return { from, noteQuery, invoiceQuery }
  }

  it('saves a technician note on the assigned appointment without editing the invoice', async () => {
    mocks.access.mockResolvedValue({ id: 'tech-a', role: 'tech' })
    const { from, noteQuery } = mockNoteSave(original)
    const response = await patchInvoice({
      fieldNote: { note: ' Saved observation ', expectedUpdatedAt: null },
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ fieldNote: original })
    expect(mocks.assertAccess).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'tech-a', role: 'tech' },
      'invoice-a',
    )
    expect(from.mock.calls.flat()).toEqual(['ops_invoices', 'ops_job_field_notes'])
    expect(noteQuery.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        appointment_id: 'appointment-a',
        note: original.note,
      }),
      { onConflict: 'appointment_id', ignoreDuplicates: true },
    )
  })

  it('does not overwrite a newer note with a stale draft', async () => {
    const { noteQuery } = mockNoteSave(null)
    const expectedUpdatedAt = '2026-12-03T11:00:00.000Z'
    const response = await patchInvoice({
      fieldNote: { note: 'Stale edit', expectedUpdatedAt },
    })

    expect(response.status).toBe(409)
    expect(noteQuery.eq).toHaveBeenCalledWith('updated_at', expectedUpdatedAt)
  })

  it('does not write a note for an unauthorized invoice', async () => {
    mocks.access.mockResolvedValue({ id: 'tech-a', role: 'tech' })
    mocks.assertAccess.mockRejectedValueOnce(new Error('Not authorized'))
    const { from } = mockNoteSave(original)
    const response = await patchInvoice({
      fieldNote: { note: 'An observation', expectedUpdatedAt: null },
    })

    expect(response.status).toBe(403)
    expect(from).not.toHaveBeenCalled()
  })
})

describe('invoice coupon tracking', () => {
  it('keeps the appointment quote equal to the retained TF35 net invoice', async () => {
    current.appointment_id = 'appointment-a'
    current.discount_amount = 35
    current.discount_metadata = {
      promo: { code: 'TF35', amount: 35 },
      gap_offer: { minimum_service_cents: 30000 },
    }
    current.ops_invoice_line_items = [
      {
        id: 'line-a',
        service_catalog_item_id: 'carpet',
        quantity: 1,
        unit_price: 300,
        line_total: 300,
      },
    ]
    queriedSubtotal = 300
    const response = await patchInvoice({})
    expect(response.status).toBe(200)
    expect(invoiceUpdate).toMatchObject({ subtotal: 300, total: 265 })
    expect(
      reportingUpdates.find((row) => row.table === 'ops_appointments')?.payload,
    ).toMatchObject({ quoted_total: 265 })
  })

  it('persists submitted order on existing invoice and appointment lines without rebilling excluded work', async () => {
    current.ops_invoice_line_items = [
      { id: 'line-a', appointment_line_item_id: 'appt-a' },
      {
        id: 'line-b',
        appointment_line_item_id: 'appt-b',
        excluded_at: '2026-10-18',
      },
      { id: 'line-c', appointment_line_item_id: 'appt-c' },
    ]
    const response = await patchInvoice({
      line_items: [
        {
          id: 'line-c',
          description: 'Third room',
          quantity: 1,
          unit_price: 200,
        },
        {
          id: 'line-b',
          description: 'Excluded room',
          quantity: 1,
          unit_price: 100,
        },
        {
          id: 'line-a',
          description: 'First room',
          quantity: 1,
          unit_price: 366,
        },
      ],
    })
    expect(response.status).toBe(200)
    expect(
      lineWrites.map(({ id, payload }) => [id, payload.sort_order]),
    ).toEqual([
      ['line-c', 0],
      ['appt-c', 0],
      ['line-b', 1],
      ['appt-b', 1],
      ['line-a', 2],
      ['appt-a', 2],
    ])
    expect(lineWrites.find((write) => write.id === 'line-b')?.payload).toEqual({
      sort_order: 1,
    })
    expect(
      lineWrites.find((write) => write.id === 'line-c')?.payload,
    ).toMatchObject({ quantity: 1, unit_price: 200, line_total: 200 })
  })

  it('updates existing reporting amounts when an invoice discount changes', async () => {
    const response = await patchInvoice({ discount_amount: 566 })
    expect(response.status).toBe(200)
    expect(reportingUpdates).toEqual([
      { table: 'revenue_entries', payload: { invoice_amount: 0 } },
      { table: 'jobs', payload: { invoice_amount: 0 } },
    ])
  })
  it('recalculates a selected coupon on the server and stores its metadata', async () => {
    const response = await patchInvoice({
      promo_code: 'partner10',
      discount_amount: 0,
    })

    expect(response.status).toBe(200)
    expect(invoiceUpdate).toMatchObject({
      subtotal: 566,
      discount_amount: 56.6,
      total: 509.4,
      discount_metadata: {
        promo: {
          code: 'PARTNER10',
          type: 'percent',
          amount: 56.6,
          applied_subtotal: 566,
        },
      },
    })
    expect(rpcCalls).toEqual([
      {
        name: 'increment_promo_use_count',
        args: { promo_id: 'promo-a' },
      },
    ])
  })

  it('does not count the same coupon twice when the invoice is saved again', async () => {
    current.discount_amount = 56.6
    current.discount_metadata = {
      promo: { code: 'PARTNER10', amount: 56.6, applied_subtotal: 566 },
    }
    promo = {
      ...promo,
      active: false,
      expires_at: '2020-01-01T00:00:00.000Z',
      max_uses: 1,
      use_count: 1,
    }

    const response = await patchInvoice({ promo_code: 'PARTNER10' })

    expect(response.status).toBe(200)
    expect(invoiceUpdate).toMatchObject({ discount_amount: 56.6 })
    expect(rpcCalls).toEqual([])
  })

  it('clears coupon tracking when a manual dollar discount is saved', async () => {
    current.discount_metadata = {
      promo: { code: 'PARTNER10' },
      source: 'walkthrough',
    }

    const response = await patchInvoice({
      promo_code: null,
      discount_amount: 30,
    })

    expect(response.status).toBe(200)
    expect(invoiceUpdate).toMatchObject({
      discount_amount: 30,
      discount_metadata: { source: 'walkthrough' },
    })
    expect(
      (invoiceUpdate?.discount_metadata as Record<string, unknown>).promo,
    ).toBeUndefined()
    expect(rpcCalls).toEqual([])
  })
})

describe('cash invoice cleanup', () => {
  it('cleans up a cash correction even when the invoice was already paid', async () => {
    current.status = 'paid'
    current.payment_method = 'square'
    current.quickbooks_invoice_id = 'qb-a'
    const response = await patchInvoice({ payment_method: 'cash' })
    expect(response.status).toBe(200)
    expect(mocks.excludeCashInvoice).toHaveBeenCalledWith(
      expect.anything(),
      'invoice-a',
    )
    expect(mocks.syncAppointment).not.toHaveBeenCalled()
    expect((await response.json()).invoice).toMatchObject({
      payment_method: 'cash',
      quickbooks_invoice_id: null,
      sync_status: 'held',
    })
  })
  it('rejects a stacked TF35 edit before any invoice line or total write', async () => {
    current.discount_amount = 35
    current.discount_metadata = {
      promo: { code: 'TF35', amount: 35 },
      gap_offer: { minimum_service_cents: 30000 },
    }
    const response = await patchInvoice({
      customer: { email: 'changed@example.test' },
      line_items: [{ id: 'new-line', quantity: 1, unit_price: 175 }],
      percentage_discount_amount: 10,
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: 'TF35 cannot combine with another discount',
    })
    expect(lineWrites).toEqual([])
    expect(invoiceUpdate).toBeNull()
    expect(reportingUpdates).toEqual([])
  })
  it('clears old offer provenance when explicitly replacing TF35', async () => {
    current.discount_amount = 35
    current.discount_metadata = {
      promo: { code: 'TF35', amount: 35 },
      gap_offer: { minimum_service_cents: 30000 },
      returning_offer: { minimum_service_cents: 30000 },
    }
    const response = await patchInvoice({ promo_code: 'PARTNER10' })
    expect(response.status).toBe(200)
    expect(invoiceUpdate?.discount_metadata).not.toHaveProperty('gap_offer')
    expect(invoiceUpdate?.discount_metadata).not.toHaveProperty(
      'returning_offer',
    )
    expect(invoiceUpdate).toMatchObject({ discount_amount: 56.6 })
  })
})

describe('restoration invoice discount PATCH', () => {
  it('saves only the fixed discount and resyncs the linked QuickBooks invoice', async () => {
    const invoice = {
      id: 'invoice-a',
      total: 1334.21,
      status: 'ready',
      payment_status: 'unpaid',
      quickbooks_invoice_id: 'qbo-invoice',
    }
    const rpc = vi.fn().mockReturnValue({
      single: vi.fn().mockResolvedValue({ data: invoice, error: null }),
    })
    const from = vi.fn()
    mocks.db.mockReturnValue({ rpc, from })

    const response = await patchInvoice({ restoration_discount_amount: 100 })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ invoice })
    expect(rpc).toHaveBeenCalledWith('save_restoration_invoice_discount', {
      p_invoice_id: 'invoice-a',
      p_amount: 100,
    })
    expect(from).not.toHaveBeenCalled()
    expect(mocks.resyncInvoice).toHaveBeenCalledWith('invoice-a')
    expect(mocks.ensureInvoiceSync).not.toHaveBeenCalled()
  })

  it('reads QuickBooks and sends exact paid evidence to the local reconciliation without a provider write', async () => {
    const rpc = vi.fn().mockReturnValue({
      single: vi.fn().mockResolvedValue({
        data: { total: 1334.21, status: 'paid', payment_method: 'quickbooks' },
        error: null,
      }),
    })
    const link = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { quickbooks_invoice_id: '8412', ops_appointments: { restoration_project_id: 'project-a' } },
        error: null,
      }),
    }
    mocks.db.mockReturnValue({ rpc, from: vi.fn().mockReturnValue(link) })
    mocks.queryPaidQBInvoiceTotals.mockResolvedValueOnce(new Map())
    expect((await patchInvoice({ restoration_quickbooks_discount_amount: 100 })).status).toBe(409)
    expect(rpc).not.toHaveBeenCalled()

    mocks.queryPaidQBInvoiceTotals.mockResolvedValueOnce(new Map([['8412', 133421]]))
    expect((await patchInvoice({ restoration_quickbooks_discount_amount: 100 })).status).toBe(200)
    expect(mocks.queryPaidQBInvoiceTotals).toHaveBeenLastCalledWith(['8412'])
    expect(rpc).toHaveBeenCalledWith('save_restoration_invoice_discount', {
      p_invoice_id: 'invoice-a',
      p_amount: 100,
      p_quickbooks_invoice_id: '8412',
      p_quickbooks_paid_cents: 133421,
    })
    expect(mocks.resyncInvoice).not.toHaveBeenCalled()
    expect(mocks.ensureInvoiceSync).not.toHaveBeenCalled()
  })

  it('rejects payment or line changes mixed into the discount request', async () => {
    expect((await patchInvoice({
      restoration_discount_amount: 100,
      line_items: [],
      payment_status: 'paid',
    })).status).toBe(400)
    expect(rpcCalls).toEqual([])
    expect(lineWrites).toEqual([])
    expect(invoiceUpdate).toBeNull()
  })

  it('rejects a technician even if the invoice belongs to their job', async () => {
    mocks.access.mockResolvedValue({ id: 'tech-a', role: 'tech' })
    expect((await patchInvoice({ restoration_discount_amount: 100 })).status).toBe(403)
    expect(rpcCalls).toEqual([])
  })

  it('leaves the existing charge editor locked for restoration invoices', async () => {
    Object.assign(current, { ops_appointments: { kind: 'restoration', restoration_project_id: 'project-a' } })
    const response = await patchInvoice({ discount_amount: 100, line_items: [] })
    expect(response.status).toBe(409)
    expect(lineWrites).toEqual([])
    expect(invoiceUpdate).toBeNull()
  })
})
