begin;
-- NULL is a fixed quantity, including every pre-existing line. Never infer
-- intent from a number that happens to match today's measurements.
alter table public.restoration_estimate_lines add column map_room_ids uuid[];
alter table public.ops_appointment_line_items add column map_room_ids uuid[];

create function public.price_restoration_map_line() returns trigger
language plpgsql set search_path = '' as $$
declare
  pid uuid;
  basis text;
  measured numeric;
  measured_rooms integer;
  estimate boolean := tg_table_name = 'restoration_estimate_lines';
begin
  if new.map_room_ids is null then return new; end if;
  if tg_op = 'UPDATE' and new.quantity is distinct from old.quantity
     and new.map_room_ids is not distinct from old.map_room_ids then
    -- Also protect manual edits made outside the restoration screen.
    new.map_room_ids := null;
    return new;
  end if;
  if estimate then
    pid := new.project_id;
    basis := new.unit;
    if new.units is not null or new.days is not null then
      raise exception 'Equipment cannot use room measurements' using errcode='22023';
    end if;
  else
    select restoration_project_id into pid from public.ops_appointments
      where id=new.appointment_id and kind='restoration';
    basis := new.pricing_unit_snapshot;
    if new.excluded_at is not null then
      raise exception 'Excluded work cannot use room measurements' using errcode='22023';
    end if;
  end if;
  if new.restoration_catalog_code is null or basis is null or basis not in ('SF','LF')
      or cardinality(new.map_room_ids)=0 then
    raise exception 'Select rooms for an SF or LF item' using errcode='22023';
  end if;
  -- Serialize with edit_restoration_plan and check the project owning the line.
  perform 1 from public.restoration_projects
    where id=pid and status='active' and invoice_id is null and billing_status='not_ready'
      and final_report_frozen_at is null and (not estimate or estimate_signed_at is null)
    for share;
  if not found then
    raise exception 'This job or estimate is locked' using errcode='22023';
  end if;
  select count(q), sum(q) into measured_rooms,measured from (
    select case when basis='SF' then coalesce(floor_sqft, round(l*w,2))
                else coalesce(plan_perimeter_ft, round(2*(l+w),2)) end as q
    from public.restoration_areas a
    cross join lateral (select (geometry->>'length_ft')::numeric as l,
                               (geometry->>'width_ft')::numeric as w) dims
    where a.project_id=pid and a.id=any(new.map_room_ids)
  ) measurements where q>0;
  if measured_rooms <> cardinality(new.map_room_ids) then
    raise exception 'Check the selected rooms and their measurements' using errcode='22023';
  end if;
  new.quantity := round(measured,2);
  new.line_total := round(new.quantity * new.unit_price,2);
  return new;
end;
$$;

create trigger price_map_line before insert or update of map_room_ids, quantity
  on public.restoration_estimate_lines for each row
  when (new.map_room_ids is not null) execute function public.price_restoration_map_line();
create trigger price_map_line before insert or update of map_room_ids, quantity
  on public.ops_appointment_line_items for each row
  when (new.map_room_ids is not null) execute function public.price_restoration_map_line();

-- Reprice within the map transaction, including room resize and undo. A room
-- deletion drops its contribution. With no rooms left, retain the last amount
-- as manual rather than deleting work or leaving an empty selection.
create function public.refresh_restoration_map_lines() returns trigger
language plpgsql set search_path = '' as $$
declare
  signed boolean;
  removed boolean := tg_op='DELETE';
begin
  if not removed and (new.floor_sqft,new.plan_perimeter_ft,new.geometry)
    is not distinct from (old.floor_sqft,old.plan_perimeter_ft,old.geometry) then
    return null;
  end if;
  select estimate_signed_at is not null into signed from public.restoration_projects
    where id=old.project_id and status='active' and invoice_id is null
      and billing_status='not_ready' and final_report_frozen_at is null for update;
  if not found then return null; end if;
  if not signed then
    update public.restoration_estimate_lines set map_room_ids =
      case when removed then nullif(array_remove(map_room_ids,old.id),'{}') else map_room_ids end
      where project_id=old.project_id and old.id=any(map_room_ids);
  end if;
  update public.ops_appointment_line_items li set map_room_ids =
    case when removed then nullif(array_remove(li.map_room_ids,old.id),'{}') else li.map_room_ids end
    from public.ops_appointments v
    where v.id=li.appointment_id and v.restoration_project_id=old.project_id
      and v.kind='restoration' and v.status <> 'cancelled' and li.excluded_at is null
      and old.id=any(li.map_room_ids);
  return null;
end;
$$;
create trigger refresh_map_lines after update of floor_sqft, plan_perimeter_ft, geometry or delete
  on public.restoration_areas for each row execute function public.refresh_restoration_map_lines();

revoke all on function public.price_restoration_map_line() from public, anon, authenticated;
revoke all on function public.refresh_restoration_map_lines() from public, anon, authenticated;
commit;
