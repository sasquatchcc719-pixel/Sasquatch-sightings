-- A mixed Work submission must either save all charges or leave nothing to
-- double-bill on retry. Only the authenticated server resolves catalog prices.
create function public.add_restoration_work_equipment(
  p_visit uuid, p_project uuid, p_equipment jsonb, p_work jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  visit_day date;
  placed integer;
  work_lines jsonb;
begin
  select a.appointment_date into visit_day
  from public.ops_appointments a
  join public.restoration_projects p on p.id = a.restoration_project_id
  where a.id = p_visit and a.kind = 'restoration' and a.status <> 'cancelled'
    and p.id = p_project and p.status = 'active' and p.invoice_id is null
    and p.billing_status = 'not_ready' and p.final_report_frozen_at is null
    and not exists (
      select 1 from public.ops_invoices i
      join public.ops_appointments v on v.id = i.appointment_id
      where v.restoration_project_id = p.id
    )
  for update of p, a;
  if visit_day is null then
    raise exception 'Check the selected visit and billing status.' using errcode = '22023';
  end if;

  if coalesce(jsonb_array_length(p_equipment), 0) = 0 or exists (
    select 1 from jsonb_to_recordset(p_equipment) as e(code text, units integer)
    left join public.restoration_catalog_items c on c.code = e.code and c.is_enabled
    where c.code is null or e.units is null or e.units not between 1 and 60
  ) then
    raise exception 'Check the equipment and unit counts.' using errcode = '22023';
  end if;

  insert into public.restoration_equipment_placements
    (project_id, catalog_code, placed_on, placed_at, area_id, map_x, map_y)
  select p_project, e.code, visit_day, now(), null, null, null
  from jsonb_to_recordset(p_equipment) as e(code text, units integer)
  cross join lateral generate_series(1, e.units);
  get diagnostics placed = row_count;

  with inserted as (
    insert into public.ops_appointment_line_items
      (appointment_id, name_snapshot, restoration_catalog_code, quantity, unit_price,
       line_total, pricing_unit_snapshot, map_room_ids, duration_minutes, buffer_minutes)
    select p_visit, w.name_snapshot, w.restoration_catalog_code, w.quantity, w.unit_price,
           w.line_total, w.pricing_unit_snapshot, w.map_room_ids, 0, 0
    from jsonb_to_recordset(p_work) as w(
      name_snapshot text, restoration_catalog_code text, quantity numeric, unit_price numeric,
      line_total numeric, pricing_unit_snapshot text, map_room_ids uuid[]
    )
    returning id, name_snapshot, quantity, unit_price, line_total, restoration_catalog_code, pricing_unit_snapshot
  )
  select coalesce(jsonb_agg(inserted), '[]'::jsonb) into work_lines from inserted;
  return jsonb_build_object('placed', placed, 'lines', work_lines);
end;
$$;

revoke all on function public.add_restoration_work_equipment(uuid,uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.add_restoration_work_equipment(uuid,uuid,jsonb,jsonb) to service_role;
