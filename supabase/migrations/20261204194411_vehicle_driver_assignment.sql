-- Changing drivers starts a fresh observation session without relabeling history.
create or replace function public.reset_fleet_dispatch_tracking()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  update public.fleet_job_trips set status='incomplete'
    where id in (select trip_id from public.fleet_dispatch_state where tracker_id=old.tracker_id) and confirmed;
  delete from public.fleet_job_trips
    where id in (select trip_id from public.fleet_dispatch_state where tracker_id=old.tracker_id) and not confirmed;
  delete from public.fleet_dispatch_state where tracker_id=old.tracker_id;
  if tg_op='DELETE' then return old; end if;
  new.enabled_at=clock_timestamp();
  return new;
end;
$$;
create trigger remove_fleet_dispatch_tracking before delete on public.fleet_dispatch_tracking
  for each row execute function public.reset_fleet_dispatch_tracking();

create function public.set_fleet_vehicle_driver(p_tracker_id uuid,p_staff_user_id uuid,p_base_tracker_id uuid default null)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare current_assignment public.fleet_dispatch_tracking; base public.fleet_dispatch_tracking;
begin
  -- Serialize driver moves, including two admins changing different vehicles.
  perform pg_advisory_xact_lock(hashtext('fleet-vehicle-driver'));
  if not exists(select 1 from public.fleet_trackers where id=p_tracker_id and enabled)
    or not exists(select 1 from public.staff_users where id=p_staff_user_id and is_active)
    then raise exception 'Active vehicle and technician required' using errcode='22023'; end if;
  select * into current_assignment from public.fleet_dispatch_tracking where tracker_id=p_tracker_id;
  if current_assignment.staff_user_id=p_staff_user_id then return; end if;
  if current_assignment.tracker_id is null then
    select * into base from public.fleet_dispatch_tracking where tracker_id=p_base_tracker_id;
    if not found then raise exception 'Saved vehicle base required' using errcode='22023'; end if;
  end if;
  -- The UI explains this move. One technician cannot drive two vehicles at once.
  delete from public.fleet_dispatch_tracking where staff_user_id=p_staff_user_id and tracker_id<>p_tracker_id;
  if current_assignment.tracker_id is not null then
    update public.fleet_dispatch_tracking set staff_user_id=p_staff_user_id where tracker_id=p_tracker_id;
  else
    insert into public.fleet_dispatch_tracking(tracker_id,staff_user_id,base_label,base_latitude,base_longitude)
      values(p_tracker_id,p_staff_user_id,base.base_label,base.base_latitude,base.base_longitude);
  end if;
end;
$$;
revoke all on function public.set_fleet_vehicle_driver(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.set_fleet_vehicle_driver(uuid,uuid,uuid) to service_role;
