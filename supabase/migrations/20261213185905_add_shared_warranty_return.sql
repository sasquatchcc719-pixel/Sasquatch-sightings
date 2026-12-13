alter table public.ops_appointments
  add column warranty_original_appointment_id uuid references public.ops_appointments(id) on delete restrict,
  add column silent_warranty_return boolean not null default false;

create unique index ops_appointments_one_warranty_return_per_original
  on public.ops_appointments (warranty_original_appointment_id)
  where warranty_original_appointment_id is not null;

-- Shared by staff booking and the owner MCP confirmation. A return never
-- re-resolves a customer or changes the original appointment or its invoice.
create function public.save_warranty_return(p_plan jsonb, p_actor uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  original public.ops_appointments;
  visit public.ops_appointments;
  receipt public.ops_invoices;
  original_id uuid := (p_plan->>'original_appointment_id')::uuid;
  concern_id uuid := (p_plan->>'service_concern_id')::uuid;
  existing_id uuid := (p_plan->>'return_appointment_id')::uuid;
  visit_date date := (p_plan->>'appointment_date')::date;
  staff_id uuid := (p_plan->>'assigned_staff_user_id')::uuid;
  start_at time := (p_plan->>'start_time')::time;
  end_at time := (p_plan->>'end_time')::time;
  minutes integer := (p_plan->>'duration_minutes')::integer;
  line_id uuid;
begin
  perform set_config('lock_timeout', '5s', true);
  if existing_id is null then
    perform public.lock_phone_booking_calendar(visit_date, staff_id, '{}'::jsonb, p_plan->>'calendar_version');
  else
    -- Match the booking lock order before locking the original and return.
    lock table public.ops_appointments in share row exclusive mode;
  end if;
  select * into strict original from public.ops_appointments
    where id = original_id and kind = 'service' and status = 'completed' for share;
  if original.updated_at is distinct from (p_plan->>'original_updated_at')::timestamptz
     or original.service_address_id is null
     or original.customer_id is distinct from (p_plan->>'customer_id')::uuid
     or original.service_address_id is distinct from (p_plan->>'service_address_id')::uuid then
    raise exception 'Original job changed; preview again';
  end if;
  if concern_id is not null then
    perform 1 from public.ops_service_concerns where id = concern_id and appointment_id = original_id
      and customer_id = original.customer_id and status = 'approved_return' for share;
    if not found then raise exception 'Warranty case is no longer approved for this job'; end if;
  elsif exists (select 1 from public.ops_service_concerns where appointment_id = original_id and status not in ('resolved','declined')) then
    raise exception 'A warranty case is now on file; preview again';
  end if;
  if exists (
    select 1 from public.ops_appointments r
    left join public.ops_service_concerns c on c.id = r.service_concern_id
    where (r.warranty_original_appointment_id = original_id or c.appointment_id = original_id)
      and r.id is distinct from existing_id
  ) then raise exception 'A warranty return is already linked to the original appointment'; end if;

  if existing_id is not null then
    select * into strict visit from public.ops_appointments where id = existing_id for update;
    if visit.updated_at is distinct from (p_plan->>'return_updated_at')::timestamptz
       or visit.id = original.id or visit.kind <> 'service'
       or visit.status not in ('booked','confirmed','on_my_way','in_progress','completed')
       or visit.quoted_total is distinct from 0
       or visit.customer_id <> original.customer_id
       or visit.service_address_id is distinct from original.service_address_id
       or (visit.service_concern_id is not null and visit.service_concern_id is distinct from concern_id)
       or (visit.warranty_original_appointment_id is not null and visit.warranty_original_appointment_id <> original_id)
       or (visit.service_concern_id is null and not exists(
         select 1 from public.ops_appointment_line_items l
         left join public.service_catalog_items s on s.id=l.service_catalog_item_id
         where l.appointment_id=visit.id and
           (s.slug='warranty-re-clean' or trim(l.name_snapshot) ~* '^warranty[[:space:]]+(re-?clean|return)([^[:alnum:]_]|$)')
       )) then raise exception 'Existing warranty return changed; preview again'; end if;
    update public.ops_appointments
      set warranty_original_appointment_id = original_id, service_concern_id = concern_id
      where id = existing_id returning * into visit;
    select * into receipt from public.ops_invoices where appointment_id = visit.id;
  else
    if minutes is null or minutes not in (60,90,120,180,240)
      or end_at <= start_at or extract(epoch from (end_at - start_at))/60 <> minutes then
      raise exception 'Invalid duration for warranty visit';
    end if;
    if exists (
      select 1 from public.blacklist b join public.ops_customers c on c.id=original.customer_id
      where public.outreach_measurement_phone(b.phone) <> ''
        and public.outreach_measurement_phone(b.phone)=public.outreach_measurement_phone(c.phone)
    ) then raise exception 'This customer is blacklisted and cannot book appointments'; end if;
    insert into public.ops_appointments (
      customer_id, service_address_id, appointment_date, start_time, end_time, assigned_staff_user_id,
      booking_channel, source, kind, status, payment_status, quoted_total, quickbooks_sync_status,
      lead_source, lead_source_key, lead_source_detail, original_lead_source, partner_id, internal_notes,
      service_concern_id, warranty_original_appointment_id, silent_warranty_return
    ) values (
      original.customer_id, original.service_address_id, visit_date, start_at, end_at, staff_id,
      coalesce(p_plan->>'booking_channel','mcp'), 'internal', 'service', 'booked', 'waived', 0, 'held',
      original.lead_source, original.lead_source_key, original.lead_source_detail, original.original_lead_source,
      original.partner_id, p_plan->>'notes', concern_id, original_id, true
    ) returning * into visit;
    insert into public.ops_appointment_line_items (
      appointment_id, name_snapshot, quantity, unit_price, line_total, duration_minutes, buffer_minutes
    ) values (visit.id, 'Warranty Return', 1, 0, 0, minutes, 0) returning id into line_id;
    insert into public.ops_invoices (appointment_id, status, payment_status, subtotal, discount_amount, total, sync_status)
      values (visit.id,'draft','waived',0,0,0,'held') returning * into receipt;
    insert into public.ops_invoice_line_items (invoice_id, appointment_line_item_id, description, quantity, unit_price, line_total)
      values (receipt.id,line_id,'Warranty Return',1,0,0);
    insert into public.ops_appointment_status_events (appointment_id,from_status,to_status,changed_by,notes)
      values (visit.id,null,'booked',p_actor,'No-charge warranty work scheduled');
    insert into public.ops_invoice_status_events (invoice_id,from_status,to_status,changed_by,notes)
      values (receipt.id,null,'draft',p_actor,'No-charge warranty invoice held from QuickBooks sync');
  end if;
  return jsonb_build_object(
    'appointment', to_jsonb(visit),
    'invoice', case when receipt.id is not null then to_jsonb(receipt) else null end,
    'linked', existing_id is not null
  );
end;
$$;
revoke all on function public.save_warranty_return(jsonb, uuid) from public, anon, authenticated;
grant execute on function public.save_warranty_return(jsonb, uuid) to service_role;

-- Old self-hosted installations may still have the booking webhook trigger.
-- A silent return must never enqueue it.
do $$
begin
  if exists (
    select 1 from pg_trigger where tgrelid = 'public.ops_appointments'::regclass
      and tgname = 'appointment_booked_trigger'
  ) then
    drop trigger appointment_booked_trigger on public.ops_appointments;
    create trigger appointment_booked_trigger after insert on public.ops_appointments
      for each row when (not new.silent_warranty_return)
      execute function public.notify_appointment_booked();
  end if;
end $$;
