-- Existing rows start with NULL so the first sync can check for a legacy
-- QuickBooks invoice. New rows receive a key before any worker can sync them.
alter table public.ops_invoices
  add column quickbooks_invoice_create_key uuid;
alter table public.ops_invoices
  alter column quickbooks_invoice_create_key set default gen_random_uuid();

alter table public.ops_batch_invoices
  add column quickbooks_invoice_create_key uuid;
alter table public.ops_batch_invoices
  alter column quickbooks_invoice_create_key set default gen_random_uuid();
