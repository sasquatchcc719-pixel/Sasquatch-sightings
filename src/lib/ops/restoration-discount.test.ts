// @vitest-environment node
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { restorationTotals } from './restoration-balance'

const db = new PGlite()
const invoiceId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const visitId = '00000000-0000-4000-8000-000000000003'

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table ops_invoices (
      id uuid primary key, status text, payment_status text, payment_method text,
      square_payment_id text, square_payment_link_id text, square_payment_link_url text,
      subtotal numeric, total numeric, discount_amount numeric, percentage_discount_amount numeric,
      discount_metadata jsonb, updated_at timestamptz, quickbooks_invoice_id text, appointment_id uuid
    );
    create table restoration_projects (
      id uuid primary key, status text, invoice_id uuid references ops_invoices,
      final_payment_paid_at timestamptz, final_payment_link_id text, deductible_credit numeric
    );
    create table ops_appointments (
      id uuid primary key, restoration_project_id uuid, payment_status text, updated_at timestamptz
    );
    create table ops_payments (invoice_id uuid, appointment_id uuid, amount_cents integer);
    create table revenue_entries (ops_invoice_id uuid, invoice_amount numeric);
    create table jobs (ops_invoice_id uuid, invoice_amount numeric);
    create table ops_appointment_line_items (appointment_id uuid, line_total numeric);
    create table ops_invoice_line_items (invoice_id uuid, line_total numeric);
    create table restoration_estimate_lines (project_id uuid, line_total numeric);
  `)
  await db.exec(
    readFileSync(
      new URL(
        '../../../supabase/migrations/20270102055321_restoration_discounts.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  )
}, 20_000)

afterAll(() => db.close())

async function saveDiscount(amount: number) {
  const { rows } = await db.query(
    'select * from public.save_restoration_invoice_discount($1,$2)',
    [invoiceId, amount],
  )
  return rows[0]
}

describe('closed restoration invoice correction', () => {
  beforeEach(async () => {
    await db.exec(`
      truncate ops_invoices, restoration_projects, ops_appointments, ops_payments, revenue_entries, jobs,
        ops_appointment_line_items, ops_invoice_line_items, restoration_estimate_lines;
      insert into ops_invoices values ('${invoiceId}', 'ready', 'unpaid', null, null, null, null, 1434.21, 1434.21, 0, 0, '{}', now(), '8412', '${visitId}');
      insert into restoration_projects (id, status, invoice_id, deductible_credit) values ('${projectId}', 'closed', '${invoiceId}', 0);
      insert into ops_appointments values ('${visitId}', '${projectId}', 'unpaid', now());
      insert into revenue_entries values ('${invoiceId}', 1434.21);
      insert into jobs values ('${invoiceId}', 1434.21);
      insert into ops_appointment_line_items values ('${visitId}', 1434.21);
      insert into ops_invoice_line_items values ('${invoiceId}', 1434.21);
      insert into restoration_estimate_lines values ('${projectId}', 1420.00);
    `)
  })

  it('applies $100 exactly once, updates reporting, and preserves work, estimate, and payment records', async () => {
    const saved = await saveDiscount(100)
    expect(saved).toMatchObject({
      total: '1334.21',
      subtotal: '1434.21',
      status: 'ready',
      payment_status: 'unpaid',
      discount_metadata: { restoration: { deductible: 0, manual: 100 } },
    })
    expect(await saveDiscount(100)).toEqual(saved)
    expect(
      (await db.query('select invoice_amount from revenue_entries')).rows,
    ).toEqual([{ invoice_amount: '1334.21' }])
    expect((await db.query('select invoice_amount from jobs')).rows).toEqual([
      { invoice_amount: '1334.21' },
    ])
    expect(
      (await db.query('select line_total from ops_invoice_line_items')).rows,
    ).toEqual([{ line_total: '1434.21' }])
    expect(
      (await db.query('select line_total from ops_appointment_line_items'))
        .rows,
    ).toEqual([{ line_total: '1434.21' }])
    expect(
      (await db.query('select line_total from restoration_estimate_lines'))
        .rows,
    ).toEqual([{ line_total: '1420.00' }])
    expect((await db.query('select * from ops_payments')).rows).toEqual([])
  })

  it('preserves a legacy deductible on a draft and removes only the ordinary discount on clear', async () => {
    await db.exec(`
      update ops_invoices set status = 'draft', discount_amount = 75, total = 1359.21;
      update restoration_projects set deductible_credit = 75;
    `)
    expect(await saveDiscount(100)).toMatchObject({
      total: '1259.21',
      discount_amount: '175',
      status: 'draft',
      discount_metadata: { restoration: { deductible: 75, manual: 100 } },
    })
    expect(await saveDiscount(0)).toMatchObject({ total: '1359.21' })
  })

  it('preserves partial payment and rejects a correction that would cover the invoice with prior funds', async () => {
    await db.exec(`
      update ops_invoices set payment_status = 'partial';
      insert into ops_payments values ('${invoiceId}', '${visitId}', 50000);
      insert into ops_payments values (null, '${visitId}', 1350);
    `)
    expect(await saveDiscount(100)).toMatchObject({
      total: '1334.21',
      payment_status: 'partial',
    })
    await expect(saveDiscount(920.71)).rejects.toMatchObject({ code: '22023' })
    expect(
      (
        await db.query(
          'select amount_cents from ops_payments order by amount_cents',
        )
      ).rows,
    ).toEqual([{ amount_cents: 1350 }, { amount_cents: 50000 }])
  })

  it('rejects a fully paid invoice, a void invoice, and an existing Square checkout', async () => {
    await db.exec("update ops_invoices set payment_status = 'paid'")
    await expect(saveDiscount(100)).rejects.toMatchObject({ code: '23000' })
    await db.exec(
      "update ops_invoices set status = 'void', payment_status = 'unpaid'",
    )
    await expect(saveDiscount(100)).rejects.toMatchObject({ code: '23000' })
    await db.exec(
      "update ops_invoices set status = 'sent', square_payment_link_id = 'existing'",
    )
    await expect(saveDiscount(100)).rejects.toMatchObject({ code: '23000' })
  })

  it('atomically reconciles an already-paid linked QuickBooks invoice without creating a local payment', async () => {
    const reconcile = async (quickBooksInvoice: string, paidCents: number) =>
      (
        await db.query(
          'select * from public.save_restoration_invoice_discount($1, 100, $2, $3)',
          [invoiceId, quickBooksInvoice, paidCents],
        )
      ).rows[0]

    await expect(reconcile('8412', 143421)).rejects.toMatchObject({
      code: '23000',
    })
    await expect(reconcile('8413', 133421)).rejects.toMatchObject({
      code: '23000',
    })
    const invoice = await reconcile('8412', 133421)
    expect(invoice).toMatchObject({
      status: 'paid',
      payment_status: 'paid',
      payment_method: 'quickbooks',
      quickbooks_invoice_id: '8412',
      total: '1334.21',
    })
    expect(await reconcile('8412', 133421)).toEqual(invoice)
    expect(
      (await db.query('select payment_status from ops_appointments')).rows,
    ).toEqual([{ payment_status: 'paid' }])
    expect((await db.query('select * from ops_payments')).rows).toEqual([])
    expect((await db.query('select invoice_amount from jobs')).rows).toEqual([
      { invoice_amount: '1334.21' },
    ])
  })

  it('gives direct execute access only to the server role', async () => {
    const rows = (
      await db.query(`
      select role, has_function_privilege(role, 'public.save_restoration_invoice_discount(uuid,numeric,text,numeric)', 'execute') as allowed
      from unnest(array['anon','authenticated','service_role']) role
    `)
    ).rows
    expect(rows).toEqual([
      { role: 'anon', allowed: false },
      { role: 'authenticated', allowed: false },
      { role: 'service_role', allowed: true },
    ])
  })
})

describe('restoration balance', () => {
  const project = {
    invoice_id: invoiceId,
    deductible_credit: 75,
    discount_amount: 100,
  }
  const invoice = {
    subtotal: 1434.21,
    total: 1259.21,
    status: 'ready',
    payment_status: 'partial',
    discount_amount: 175,
    discount_metadata: { restoration: { deductible: 75, manual: 100 } },
    square_payment_id: null,
    square_paid_cents: null,
  }

  it('updates the running total before closing and subtracts the deposit from the discounted balance once', () => {
    const payments = [{ amount_cents: 50000 }]
    const expected = {
      gross: 1434.21,
      deductibleCredit: 75,
      discountAmount: 100,
      netCents: 125921,
      paidCents: 50000,
      balanceCents: 75921,
    }
    expect(restorationTotals(project, null, 1434.21, payments)).toEqual(
      expected,
    )
    expect(restorationTotals(project, invoice, 9999, payments)).toEqual(
      expected,
    )
  })

  it('counts the Square payment once when both invoice and project record it', () => {
    expect(
      restorationTotals(
        project,
        {
          ...invoice,
          status: 'paid',
          payment_status: 'paid',
          square_payment_id: 'square-1',
          square_paid_cents: 75921,
        },
        1434.21,
        [
          { amount_cents: 50000 },
          { amount_cents: 75921, square_payment_id: 'square-1' },
        ],
      ).balanceCents,
    ).toBe(0)
  })
})
