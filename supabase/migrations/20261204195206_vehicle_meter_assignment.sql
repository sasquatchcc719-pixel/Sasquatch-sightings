-- Equipment meters belong to a physical vehicle, independently of its driver.
alter table public.fleet_assets add column vehicle_tracker_id uuid references public.fleet_trackers(id) on delete set null;
create index fleet_assets_vehicle on public.fleet_assets(vehicle_tracker_id) where vehicle_tracker_id is not null;

create function public.log_assigned_vehicle_meter(p_asset_id uuid,p_reading numeric,p_staff_user_id uuid,p_actor_user_id uuid,p_tracker_id uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare asset public.fleet_assets;
begin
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
