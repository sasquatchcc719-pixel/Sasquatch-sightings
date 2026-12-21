// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { queryPaidQBInvoiceTotals } from '@/lib/quickbooks-api'
import { reconcileQuickBooksPayments } from './quickbooks-payment-reconciliation'

vi.mock('@/lib/quickbooks-api', () => ({ queryPaidQBInvoiceTotals: vi.fn() }))

describe('QuickBooks payment reconciliation', () => {
  it('updates the invoice and job, repairs legacy payments, and skips mismatches and concurrent changes', async () => {
    const invoice = {
      id: 'invoice',
      status: 'ready',
      payment_status: 'unpaid',
      appointment_id: 'job',
      total: 496,
      quickbooks_invoice_id: '7480',
      updated_at: '2026-12-21T00:00:00Z',
    }
    const legacy = {
      ...invoice,
      id: 'legacy',
      status: 'paid',
      appointment_id: 'legacy-job',
      quickbooks_invoice_id: '6711',
    }
    const changed = {
      ...invoice,
      id: 'changed',
      appointment_id: 'changed-job',
      quickbooks_invoice_id: '7520',
    }
    const mismatch = {
      ...invoice,
      id: 'mismatch',
      quickbooks_invoice_id: '7470',
    }
    const consistent = {
      ...legacy,
      id: 'consistent',
      payment_status: 'paid',
      ops_appointments: { payment_status: 'paid' },
      quickbooks_invoice_id: '7521',
    }
    const batch = {
      id: 'batch',
      status: 'sent',
      total: 350,
      quickbooks_invoice_id: '7522',
      updated_at: invoice.updated_at,
    }
    vi.mocked(queryPaidQBInvoiceTotals).mockImplementation(async (ids) => {
      const totals = new Map([
        ['7480', 49600],
        ['6711', 49600],
        ['7520', 49600],
        ['7470', 90560],
        ['7522', 35000],
      ])
      return new Map([...totals].filter(([id]) => ids.includes(id)))
    })

    const writes: Array<{
      table: string
      filters: URLSearchParams
      patch: Record<string, string>
    }> = []
    const fetch = vi.fn(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input))
        const table = url.pathname.split('/').at(-1)!
        if (init?.method === 'GET') {
          return Response.json(
            table === 'ops_invoices'
              ? [invoice, legacy, changed, mismatch, consistent]
              : [batch],
          )
        }

        const id = url.searchParams.get('id')?.replace(/^eq\./, '')
        writes.push({
          table,
          filters: url.searchParams,
          patch: JSON.parse(String(init?.body)),
        })
        if (table === 'ops_appointments')
          return new Response(null, { status: 204 })
        return Response.json(id === 'changed' ? [] : [{ id }])
      },
    )
    const db = createClient('https://db.example.test', 'test-key', {
      global: { fetch },
    })

    await expect(reconcileQuickBooksPayments(db)).resolves.toBe(3)
    expect(queryPaidQBInvoiceTotals).toHaveBeenNthCalledWith(1, [
      '7480',
      '6711',
      '7520',
      '7470',
    ])
    expect(queryPaidQBInvoiceTotals).toHaveBeenNthCalledWith(2, ['7522'])
    expect(writes.map(({ filters }) => filters.get('id'))).toEqual([
      'eq.invoice',
      'eq.job',
      'eq.legacy',
      'eq.legacy-job',
      'eq.changed',
      'eq.batch',
    ])
    expect(writes[0].filters.get('updated_at')).toBe(`eq.${invoice.updated_at}`)
    expect(writes[0].patch).toMatchObject({
      status: 'paid',
      payment_status: 'paid',
      payment_method: 'quickbooks',
    })
    expect(writes[1].filters.get('payment_status')).toBe('in.(unpaid,partial)')
    expect(writes[1].patch.payment_status).toBe('paid')
    expect(writes.at(-1)?.patch).toEqual({
      status: 'paid',
      updated_at: expect.any(String),
    })
  })
})
