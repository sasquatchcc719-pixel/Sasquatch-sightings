-- Calendar plans last for one Mountain-time date; unplanned days use stable defaults.
create table public.fleet_vehicle_driver_defaults (
  tracker_id uuid primary key references public.fleet_trackers(id) on delete cascade,
  staff_user_id uuid references public.staff_users(id),
  updated_at timestamptz not null default clock_timestamp()
);
create table public.fleet_vehicle_driver_days (
  work_date date not null,
  tracker_id uuid not null references public.fleet_trackers(id) on delete cascade,
  staff_user_id uuid references public.staff_users(id),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(work_date,tracker_id)
);
create unique index fleet_driver_once_per_day on public.fleet_vehicle_driver_days(work_date,staff_user_id) where staff_user_id is not null;
alter table public.fleet_vehicle_driver_defaults enable row level security;
alter table public.fleet_vehicle_driver_days enable row level security;
revoke all on public.fleet_vehicle_driver_defaults,public.fleet_vehicle_driver_days from public,anon,authenticated;
grant all on public.fleet_vehicle_driver_defaults,public.fleet_vehicle_driver_days to service_role;
insert into public.fleet_vehicle_driver_defaults(tracker_id,staff_user_id)
  select tracker_id,staff_user_id from public.fleet_dispatch_tracking;

create function public.read_fleet_vehicle_driver_plan(p_date date)
returns table(tracker_id uuid,staff_user_id uuid,enabled_at timestamptz)
language sql stable security invoker set search_path=public,pg_temp as $$
  select t.id,s.id,
    coalesce(p.updated_at,d.updated_at)
  from public.fleet_trackers t
  left join public.fleet_vehicle_driver_days p on p.tracker_id=t.id and p.work_date=p_date
  left join public.fleet_vehicle_driver_defaults d on d.tracker_id=t.id
  left join public.staff_users s on s.id=case when p.tracker_id is not null then p.staff_user_id else d.staff_user_id end and s.is_active
  where t.enabled;
$$;

create function public.apply_fleet_vehicle_driver_day()
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare assignment record; today date;
begin
  perform pg_advisory_xact_lock(hashtext('fleet-vehicle-driver'));
  today := (clock_timestamp() at time zone 'America/Denver')::date;
  -- Release changed drivers first so swaps cannot clear a just-applied driver.
  for assignment in select c.tracker_id from public.fleet_dispatch_tracking c
    join public.read_fleet_vehicle_driver_plan(today) p using(tracker_id)
    where c.staff_user_id is distinct from p.staff_user_id and c.staff_user_id is not null
  loop perform public.set_fleet_vehicle_driver(assignment.tracker_id,null,null); end loop;
  for assignment in select p.* from public.read_fleet_vehicle_driver_plan(today) p
    join public.fleet_dispatch_tracking c using(tracker_id)
    where c.staff_user_id is distinct from p.staff_user_id
  loop perform public.set_fleet_vehicle_driver(assignment.tracker_id,assignment.staff_user_id,null); end loop;
end;
$$;

create function public.set_fleet_vehicle_driver_day(
  p_date date,p_tracker_id uuid,p_staff_user_id uuid,p_base_tracker_id uuid default null,
  p_expected_assignments jsonb default null
) returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare base public.fleet_dispatch_tracking;
begin
  perform pg_advisory_xact_lock(hashtext('fleet-vehicle-driver'));
  if p_date is null or not exists(select 1 from public.fleet_trackers where id=p_tracker_id and enabled)
    or (p_staff_user_id is not null and not exists(select 1 from public.staff_users where id=p_staff_user_id and is_active))
    then raise exception 'Active vehicle, technician and date required' using errcode='22023'; end if;
  if p_expected_assignments is not null then
    if jsonb_typeof(p_expected_assignments)<>'array' then raise exception 'Assignment snapshot required' using errcode='22023'; end if;
    if (select count(*) from public.read_fleet_vehicle_driver_plan(p_date))<>jsonb_array_length(p_expected_assignments)
      or exists(select 1 from jsonb_to_recordset(p_expected_assignments) e(tracker_id uuid,staff_user_id uuid,enabled_at timestamptz)
        full join public.read_fleet_vehicle_driver_plan(p_date) c using(tracker_id)
        where e.tracker_id is null or c.tracker_id is null or c.staff_user_id is distinct from e.staff_user_id or c.enabled_at is distinct from e.enabled_at)
      then raise exception 'Vehicle assignments changed' using errcode='40001'; end if;
  end if;
  if not exists(select 1 from public.fleet_dispatch_tracking where tracker_id=p_tracker_id) and p_staff_user_id is not null then
    select * into base from public.fleet_dispatch_tracking where tracker_id=p_base_tracker_id;
    if not found then raise exception 'Saved vehicle base required' using errcode='22023'; end if;
    insert into public.fleet_dispatch_tracking(tracker_id,staff_user_id,base_label,base_latitude,base_longitude)
      values(p_tracker_id,null,base.base_label,base.base_latitude,base.base_longitude);
    insert into public.fleet_vehicle_driver_defaults(tracker_id,staff_user_id) values(p_tracker_id,null) on conflict do nothing;
  end if;
  -- First edit freezes a complete date snapshot; later days do not inherit it.
  insert into public.fleet_vehicle_driver_days(work_date,tracker_id,staff_user_id)
    select p_date,tracker_id,staff_user_id from public.read_fleet_vehicle_driver_plan(p_date) on conflict do nothing;
  update public.fleet_vehicle_driver_days set staff_user_id=null,updated_at=clock_timestamp()
    where work_date=p_date and staff_user_id=p_staff_user_id and tracker_id<>p_tracker_id;
  update public.fleet_vehicle_driver_days set staff_user_id=p_staff_user_id,updated_at=clock_timestamp()
    where work_date=p_date and tracker_id=p_tracker_id and staff_user_id is distinct from p_staff_user_id;
  if p_date=(clock_timestamp() at time zone 'America/Denver')::date then perform public.apply_fleet_vehicle_driver_day(); end if;
end;
$$;

-- Refresh before telemetry and meter writes, even if the minute cron was delayed.
create function public.refresh_fleet_vehicle_driver_day()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin perform public.apply_fleet_vehicle_driver_day(); return null; end;
$$;
create trigger apply_daily_driver_before_points before insert on public.fleet_tracker_points
  for each statement execute function public.refresh_fleet_vehicle_driver_day();

revoke all on function public.read_fleet_vehicle_driver_plan(date),public.apply_fleet_vehicle_driver_day(),public.set_fleet_vehicle_driver_day(date,uuid,uuid,uuid,jsonb),public.refresh_fleet_vehicle_driver_day() from public,anon,authenticated;
grant execute on function public.read_fleet_vehicle_driver_plan(date),public.apply_fleet_vehicle_driver_day(),public.set_fleet_vehicle_driver_day(date,uuid,uuid,uuid,jsonb),public.refresh_fleet_vehicle_driver_day() to service_role;

create or replace function public.log_assigned_vehicle_meter(p_asset_id uuid,p_reading numeric,p_staff_user_id uuid,p_actor_user_id uuid,p_tracker_id uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare asset public.fleet_assets;
begin
  perform public.apply_fleet_vehicle_driver_day();
  -- Same lock as driver reassignment: an old clock-in form cannot race a move.
  perform pg_advisory_xact_lock(hashtext('fleet-vehicle-driver'));
  if p_reading is null or not (p_reading between 0 and 1000000000)
    or not exists(select 1 from public.fleet_dispatch_tracking c
      join public.fleet_trackers t on t.id=c.tracker_id and t.enabled
      join public.staff_users s on s.id=c.staff_user_id and s.is_active
      where c.tracker_id=p_tracker_id and c.staff_user_id=p_staff_user_id and s.user_id=p_actor_user_id)
    then raise exception 'Current vehicle assignment required' using errcode='22023'; end if;
  select * into asset from public.fleet_assets where id=p_asset_id and active and vehicle_tracker_id=p_tracker_id for update;
  if not found or asset.meter_type='none' or p_reading<asset.current_meter
    then raise exception 'Valid meter for assigned vehicle required' using errcode='22023'; end if;
  insert into public.asset_meter_logs(asset_id,user_id,reading) values(p_asset_id,p_actor_user_id,p_reading);
  update public.fleet_assets set current_meter=p_reading where id=p_asset_id;
end;
$$;
revoke all on function public.log_assigned_vehicle_meter(uuid,numeric,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.log_assigned_vehicle_meter(uuid,numeric,uuid,uuid,uuid) to service_role;
