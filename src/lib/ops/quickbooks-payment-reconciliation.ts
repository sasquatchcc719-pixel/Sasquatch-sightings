import type { SupabaseClient } from '@supabase/supabase-js'
import { queryPaidQBInvoiceTotals } from '@/lib/quickbooks-api'

const PAGE_SIZE = 100
const OPEN_PAYMENT_STATUSES = ['unpaid', 'partial']

type InvoiceCandidate = {
  id: string
  status: string
  total: number
  updated_at: string | null
  quickbooks_invoice_id: string
  appointment_id?: string
  payment_status?: string
  ops_appointments?: { payment_status: string } | null
}

/**
 * Read the balance of linked invoices directly so an idle sync queue,
 * missed polling window, or a partial payment cannot determine paid status.
 */
export async function reconcileQuickBooksPayments(supabase: SupabaseClient) {
  let paymentsUpdated = 0

  for (const table of ['ops_invoices', 'ops_batch_invoices'] as const) {
    const isBatch = table === 'ops_batch_invoices'
    const columns = 'id, status, total, updated_at, quickbooks_invoice_id'
    let lastId: string | undefined

    while (true) {
      const query = supabase
        .from(table)
        .select(
          isBatch
            ? columns
            : `${columns}, appointment_id, payment_status, ops_appointments (payment_status)`,
        )
        .not('quickbooks_invoice_id', 'is', null)
        .gt('total', 0)
        .order('id')
        .limit(PAGE_SIZE)
      if (isBatch) {
        query.in('status', ['ready', 'sent'])
      } else {
        query.or(
          'and(status.in.(ready,pending,sent),payment_status.in.(unpaid,partial),or(payment_method.is.null,payment_method.neq.cash)),and(status.eq.paid,payment_method.eq.quickbooks)',
        )
      }
      if (lastId) query.gt('id', lastId)

      const { data, error } = await query.returns<InvoiceCandidate[]>()
      if (error) throw error
      if (!data?.length) break

      const candidates = data.filter(
        (invoice) =>
          invoice.status !== 'paid' ||
          OPEN_PAYMENT_STATUSES.includes(invoice.payment_status ?? '') ||
          OPEN_PAYMENT_STATUSES.includes(
            invoice.ops_appointments?.payment_status ?? '',
          ),
      )
      const paidTotals = await queryPaidQBInvoiceTotals(
        candidates.map((invoice) => invoice.quickbooks_invoice_id),
      )

      for (const invoice of candidates) {
        if (
          paidTotals.get(invoice.quickbooks_invoice_id) !==
          Math.round(Number(invoice.total) * 100)
        ) {
          continue
        }

        const now = new Date().toISOString()
        const update = supabase
          .from(table)
          .update({
            status: 'paid',
            updated_at: now,
            ...(isBatch
              ? {}
              : { payment_status: 'paid', payment_method: 'quickbooks' }),
          })
          .eq('id', invoice.id)
          .eq('status', invoice.status)
          .eq('total', invoice.total)
          .eq('quickbooks_invoice_id', invoice.quickbooks_invoice_id)
        if (invoice.updated_at) {
          update.eq('updated_at', invoice.updated_at)
        } else {
          update.is('updated_at', null)
        }

        const { data: saved, error: saveError } = await update.select('id')
        if (saveError) throw saveError
        if (!saved?.length) continue

        if (invoice.appointment_id) {
          const { error: appointmentError } = await supabase
            .from('ops_appointments')
            .update({ payment_status: 'paid', updated_at: now })
            .eq('id', invoice.appointment_id)
            .in('payment_status', OPEN_PAYMENT_STATUSES)
          if (appointmentError) throw appointmentError
        }

        paymentsUpdated++
      }

      if (data.length < PAGE_SIZE) break
      lastId = data[data.length - 1].id
    }
  }

  return paymentsUpdated
}
