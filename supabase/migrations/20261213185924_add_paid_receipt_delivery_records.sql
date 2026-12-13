create table public.ops_paid_receipt_deliveries (
  id uuid primary key,
  invoice_id uuid not null references public.ops_invoices(id) on delete restrict,
  recipient text not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'unknown')),
  provider_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'sent') = (provider_id is not null and sent_at is not null))
);
-- An unresolved provider result remains authoritative even after the
-- provider's idempotency window has elapsed.
create unique index ops_paid_receipt_one_unresolved_send
  on public.ops_paid_receipt_deliveries(invoice_id) where status in ('sending', 'unknown');
alter table public.ops_paid_receipt_deliveries enable row level security;
revoke all on public.ops_paid_receipt_deliveries from public, anon, authenticated;
grant select, insert, update on public.ops_paid_receipt_deliveries to service_role;
