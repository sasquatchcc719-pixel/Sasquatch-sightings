begin;

alter table public.restoration_projects
  add column discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0);

-- A closed loss has one final invoice. Edit its adjustment and reporting rows
-- in one transaction, without rewriting any charges or payment records.
create function public.save_restoration_invoice_discount(
  p_invoice_id uuid,
  p_amount numeric,
  p_quickbooks_invoice_id text default null,
  p_quickbooks_paid_cents numeric default null
) returns public.ops_invoices
language plpgsql set search_path = '' as $$
declare
  project public.restoration_projects;
  invoice public.ops_invoices;
  paid_cents numeric;
  deductible numeric;
  previous_manual numeric;
  new_total numeric;
  verify_quickbooks boolean := p_quickbooks_invoice_id is not null;
begin
  if p_amount is null or p_amount < 0 or p_amount >= 10000000000
     or p_amount <> round(p_amount, 2) then
    raise exception 'Enter a nonnegative dollar amount with up to two decimal places.' using errcode = '22023';
  end if;

  select * into project from public.restoration_projects
    where invoice_id = p_invoice_id and status = 'closed' for update;
  if not found then
    raise exception 'This invoice is not the final invoice for a closed restoration job.' using errcode = 'P0002';
  end if;

  select * into strict invoice from public.ops_invoices
    where id = p_invoice_id for update;
  select coalesce(sum(payment.amount_cents), 0) into paid_cents
    from public.ops_payments payment
    where payment.invoice_id = p_invoice_id or exists (
      select 1 from public.ops_appointments visit
      where visit.id = payment.appointment_id and visit.restoration_project_id = project.id
    );

  if invoice.discount_metadata ?| array['promo', 'gap_offer', 'returning_offer'] then
    raise exception 'Review the existing promotion before changing the discount.' using errcode = '23000';
  end if;

  deductible := coalesce(
    (invoice.discount_metadata #>> '{restoration,deductible}')::numeric,
    least(greatest(coalesce(project.deductible_credit, 0), 0), coalesce(invoice.discount_amount, 0))
  );
  previous_manual := greatest(0, coalesce(invoice.discount_amount, 0) - deductible);
  new_total := round(invoice.total + previous_manual - p_amount, 2);
  if verify_quickbooks then
    if invoice.quickbooks_invoice_id is distinct from p_quickbooks_invoice_id
       or p_quickbooks_paid_cents is null or p_quickbooks_paid_cents <= 0
       or round(new_total * 100) is distinct from p_quickbooks_paid_cents then
      raise exception 'The confirmed QuickBooks payment must match the invoice after the discount.' using errcode = '23000';
    end if;

    if invoice.status = 'paid' and invoice.payment_status = 'paid'
       and invoice.payment_method = 'quickbooks' and p_amount = previous_manual then
      return invoice;
    end if;

    if paid_cents <> 0 or invoice.payment_method = 'cash' then
      raise exception 'Reconcile the existing local payments before recording QuickBooks payment.' using errcode = '23000';
    end if;
  end if;

  if coalesce(invoice.status, '') not in ('draft', 'ready', 'pending', 'sent') or
     coalesce(invoice.payment_status, '') not in ('unpaid', 'partial') or
     invoice.square_payment_id is not null or project.final_payment_paid_at is not null then
    raise exception 'This invoice is no longer open for a discount.' using errcode = '23000';
  end if;

  if paid_cents > 0 and paid_cents >= round(invoice.total * 100) then
    raise exception 'This invoice is already covered by recorded payments.' using errcode = '23000';
  end if;

  if p_amount = previous_manual and not verify_quickbooks then
    return invoice;
  end if;

  if coalesce(invoice.square_payment_link_id, invoice.square_payment_link_url,
              project.final_payment_link_id) is not null then
    raise exception 'An existing Square checkout must be reconciled before changing this discount.' using errcode = '23000';
  end if;

  if p_amount + deductible + coalesce(invoice.percentage_discount_amount, 0) > invoice.subtotal
     or new_total < 0 or (paid_cents > 0 and round(new_total * 100) <= paid_cents) then
    raise exception 'The discount must fit the work subtotal and leave any recorded payment below the new total.' using errcode = '22023';
  end if;

  update public.ops_invoices
    set discount_amount = deductible + p_amount,
        discount_metadata = coalesce(invoice.discount_metadata, '{}'::jsonb)
          || jsonb_build_object('restoration', jsonb_build_object(
            'deductible', deductible, 'manual', p_amount
          )),
        total = new_total,
        updated_at = now()
    where id = p_invoice_id returning * into invoice;

  if verify_quickbooks then
    update public.ops_invoices
      set status = 'paid', payment_status = 'paid', payment_method = 'quickbooks'
      where id = p_invoice_id returning * into invoice;
    update public.ops_appointments
      set payment_status = 'paid', updated_at = now()
      where id = invoice.appointment_id and restoration_project_id = project.id;
  end if;

  update public.revenue_entries set invoice_amount = new_total where ops_invoice_id = p_invoice_id;
  update public.jobs set invoice_amount = new_total where ops_invoice_id = p_invoice_id;
  return invoice;
end;
$$;

revoke execute on function public.save_restoration_invoice_discount(uuid, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.save_restoration_invoice_discount(uuid, numeric, text, numeric) to service_role;

commit;
