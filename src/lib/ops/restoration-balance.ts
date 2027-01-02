import type { SupabaseClient } from '@supabase/supabase-js'
import {
  invoiceRestorationDiscounts,
  restorationDiscounts,
} from '@/lib/ops/restoration-discount'

type RestorationBilling = {
  invoice_id: string | null
  deductible_credit: number | null
  discount_amount: number | null
}

type RestorationInvoiceBalance = NonNullable<
  Awaited<ReturnType<typeof loadRestorationInvoiceBalance>>
>

export async function loadRestorationInvoiceBalance(
  supabase: SupabaseClient,
  invoiceId: string | null,
) {
  if (!invoiceId) return null
  const { data, error } = await supabase
    .from('ops_invoices')
    .select(
      'subtotal, total, status, payment_status, discount_amount, discount_metadata, square_payment_id, square_paid_cents',
    )
    .eq('id', invoiceId)
    .single()
  if (error) throw error
  return data
}

export function restorationTotals(
  project: RestorationBilling,
  invoice: RestorationInvoiceBalance | null,
  gross: number,
  payments: { amount_cents: number; square_payment_id?: string | null }[],
) {
  const discounts = invoice
    ? invoiceRestorationDiscounts(invoice, project.deductible_credit)
    : restorationDiscounts(
        gross,
        Number(project.deductible_credit ?? 0),
        Number(project.discount_amount ?? 0),
      )
  const netCents = invoice
    ? Math.round(Number(invoice.total) * 100)
    : Math.round(gross * 100) -
      Math.round((discounts.deductible + discounts.manual) * 100)
  let paidCents = payments.reduce(
    (sum, payment) => sum + Number(payment.amount_cents),
    0,
  )
  if (
    invoice?.square_payment_id &&
    !payments.some(
      (payment) => payment.square_payment_id === invoice.square_payment_id,
    )
  ) {
    paidCents += Number(invoice.square_paid_cents ?? 0)
  }
  if (invoice?.status === 'paid' || invoice?.payment_status === 'paid') {
    paidCents = Math.max(paidCents, netCents)
  }

  return {
    gross: invoice ? Number(invoice.subtotal) : gross,
    deductibleCredit: discounts.deductible,
    discountAmount: discounts.manual,
    netCents,
    paidCents,
    balanceCents: invoice?.status === 'void' ? 0 : netCents - paidCents,
  }
}

/** The Money card and Square both use the saved invoice as soon as it exists. */
export async function getRestorationBalanceCents(
  supabase: SupabaseClient,
  projectId: string,
) {
  const { data: project, error: projectError } = await supabase
    .from('restoration_projects')
    .select('id, invoice_id, deductible_credit, discount_amount')
    .eq('id', projectId)
    .maybeSingle()
  if (projectError) throw projectError
  if (!project) return null

  const { data: visits, error: visitError } = await supabase
    .from('ops_appointments')
    .select('id, ops_appointment_line_items ( line_total )')
    .eq('restoration_project_id', projectId)
  if (visitError) throw visitError

  const visitIds = (visits ?? []).map((visit) => visit.id)
  const paymentFilter = restorationPaymentsFilter(visitIds, project.invoice_id)
  const [
    invoice,
    { data: billing, error: billingError },
    { data: payments, error: paymentError },
  ] = await Promise.all([
    loadRestorationInvoiceBalance(supabase, project.invoice_id),
    project.invoice_id
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from('restoration_equipment_billing')
          .select('line_total')
          .eq('project_id', projectId),
    paymentFilter
      ? supabase
          .from('ops_payments')
          .select('amount_cents, square_payment_id')
          .or(paymentFilter)
      : Promise.resolve({ data: [], error: null }),
  ])
  if (billingError) throw billingError
  if (paymentError) throw paymentError

  const lineTotal = (visits ?? []).reduce((sum, visit) => {
    const lines = visit.ops_appointment_line_items ?? []
    return (
      sum +
      lines.reduce((subtotal, line) => subtotal + Number(line.line_total), 0)
    )
  }, 0)
  const equipmentTotal = (billing ?? []).reduce(
    (sum, line) => sum + Number(line.line_total),
    0,
  )
  const gross = Math.round((lineTotal + equipmentTotal) * 100) / 100
  return restorationTotals(project, invoice, gross, payments ?? [])
}

export function restorationPaymentsFilter(
  visitIds: string[],
  invoiceId: string | null,
) {
  return [
    visitIds.length ? `appointment_id.in.(${visitIds.join(',')})` : '',
    invoiceId ? `invoice_id.eq.${invoiceId}` : '',
  ]
    .filter(Boolean)
    .join(',')
}

/** The most recent visit on a project — where a final payment gets anchored. */
export async function getMostRecentVisitId(
  supabase: SupabaseClient,
  projectId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from('ops_appointments')
    .select('id')
    .eq('restoration_project_id', projectId)
    .order('appointment_date', { ascending: false })
    .order('start_time', { ascending: false })
    .limit(1)
    .maybeSingle()

  return data?.id ?? null
}
