-- Unassigned vehicles retain their saved base, telemetry and historical drivers.
alter table public.fleet_dispatch_tracking alter column staff_user_id drop not null;

-- Keep the first arrival fix marked as a gap when it follows an implausible GPS jump.
create or replace function public.record_fleet_job_journeys()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  p record; cfg public.fleet_dispatch_tracking; st public.fleet_dispatch_state;
  trip public.fleet_job_trips; target jsonb; candidate jsonb; stable jsonb;
  job record; tracker_name text; staff_auth uuid; visit_id uuid;
  gap double precision; step double precision; outside boolean; bad_step boolean;
  started timestamptz; radius double precision; sample jsonb;
begin
  for p in select * from inserted_points order by tracker_id,recorded_at,id loop
    select * into cfg from public.fleet_dispatch_tracking where tracker_id=p.tracker_id for update;
    if not found or cfg.staff_user_id is null or p.recorded_at < cfg.enabled_at or (p.latitude=0 and p.longitude=0) or coalesce(p.satellites,4)<4 then continue; end if;
    insert into public.fleet_dispatch_state(tracker_id) values(p.tracker_id) on conflict do nothing;
    select * into st from public.fleet_dispatch_state where tracker_id=p.tracker_id for update;
    -- Late older uploads remain in raw history; never rewrite an established
    -- invoice timeline from an out-of-order point.
    if st.last_at is not null and p.recorded_at <= st.last_at then continue; end if;
    select name into tracker_name from public.fleet_trackers where id=p.tracker_id;
    select user_id into staff_auth from public.staff_users where id=cfg.staff_user_id;
    gap=extract(epoch from (p.recorded_at-st.last_at));
    step=public.fleet_distance_m(st.latitude,st.longitude,p.latitude,p.longitude);
    bad_step=coalesce(gap>90 or (gap>0 and step/gap>55),false);
    if bad_step then st.candidate_stop=null; st.uncertain=true; end if;
    stable=st.stable_stop;

    if stable is not null then
      radius=case when stable->>'kind'='base' then 200 else 150 end;
      outside=public.fleet_distance_m((stable->>'lat')::double precision,(stable->>'lng')::double precision,p.latitude,p.longitude)>radius;
      if st.trip_id is null and outside then
        insert into public.fleet_job_trips(tracker_id,staff_user_id,tracker_name,origin_appointment_id,origin_label,departed_at,last_observed_at,signal_gaps)
        values(p.tracker_id,cfg.staff_user_id,tracker_name,(stable->>'appointment_id')::uuid,stable->>'label',p.recorded_at,p.recorded_at,case when st.uncertain and not bad_step then 1 else 0 end) returning id into st.trip_id;
      elsif st.trip_id is not null and not outside then
        delete from public.fleet_job_trips where id=st.trip_id and not confirmed;
        st.trip_id=null;
      end if;
      if st.trip_id is not null and outside then
        select * into trip from public.fleet_job_trips where id=st.trip_id;
        if bad_step then
          update public.fleet_job_trips set departed_at=p.recorded_at,route='[]',observed_distance_m=0 where id=st.trip_id;
          trip.departed_at=p.recorded_at;
        end if;
        if p.recorded_at-trip.departed_at>=interval '30 seconds' then
          update public.fleet_job_trips set confirmed=true where id=st.trip_id;
          if stable->>'visit_id' is not null then
            update public.fleet_job_visits set departed_at=trip.departed_at where id=(stable->>'visit_id')::uuid;
          end if;
          st.stable_stop=null; stable=null; st.candidate_stop=null;
        end if;
      end if;
    end if;

    if stable is null then
      target=null;
      if coalesce(p.speed_mps,0)<=2.5 then
        if public.fleet_distance_m(cfg.base_latitude,cfg.base_longitude,p.latitude,p.longitude)<=150 then
          target=jsonb_build_object('kind','base','label',cfg.base_label,'lat',cfg.base_latitude,'lng',cfg.base_longitude);
        else
          select a.id,sa.street_1,sa.city,coalesce(sa.latitude,a.gps_lat)::double precision lat,coalesce(sa.longitude,a.gps_lng)::double precision lng
          into job from public.ops_appointments a
          join public.ops_service_addresses sa on sa.id=a.service_address_id
          where a.appointment_date=(p.recorded_at at time zone 'America/Denver')::date
            and a.assigned_staff_user_id in (cfg.staff_user_id,staff_auth)
            and a.status<>'cancelled' and a.parked_at is null
            and (
              (sa.geocoded_at is not null and sa.geocode_source in ('nominatim-street-verified','nominatim-street-verified-backfill','colorado-state-address-point','repair:colorado-springs-address-point'))
              or (sa.latitude is null and a.gps_lat is not null and a.gps_lng is not null)
            )
            and public.fleet_distance_m(coalesce(sa.latitude,a.gps_lat)::double precision,coalesce(sa.longitude,a.gps_lng)::double precision,p.latitude,p.longitude)<=100
          order by public.fleet_distance_m(coalesce(sa.latitude,a.gps_lat)::double precision,coalesce(sa.longitude,a.gps_lng)::double precision,p.latitude,p.longitude),abs(extract(epoch from ((p.recorded_at at time zone 'America/Denver')::time-a.start_time))),a.id limit 1;
          if found then target=jsonb_build_object('kind','job','appointment_id',job.id,'label',concat_ws(', ',job.street_1,job.city),'lat',job.lat,'lng',job.lng); end if;
        end if;
      end if;
      if target is not null then
        candidate=st.candidate_stop;
        if candidate is null or candidate->>'kind'<>target->>'kind' or coalesce(candidate->>'appointment_id','')<>coalesce(target->>'appointment_id','') then
          candidate=target||jsonb_build_object('since',p.recorded_at,'gps_lat',p.latitude,'gps_lng',p.longitude,'gap',bad_step);
        end if;
        st.candidate_stop=candidate;
        started=(candidate->>'since')::timestamptz;
        if p.recorded_at-started>=interval '60 seconds' then
          if st.trip_id is not null then
            update public.fleet_job_trips set
              confirmed=true,status='arrived',arrived_at=started,destination_label=target->>'label',destination_appointment_id=(target->>'appointment_id')::uuid,
              route=coalesce((select jsonb_agg(v order by ord) from jsonb_array_elements(route) with ordinality e(v,ord) where (v->>'at')::timestamptz<started),'[]')||jsonb_build_array(jsonb_build_object('at',started,'lat',(candidate->>'gps_lat')::double precision,'lng',(candidate->>'gps_lng')::double precision,'gap',coalesce((candidate->>'gap')::boolean,false)))
            where id=st.trip_id;
            st.trip_id=null;
          end if;
          if target->>'kind'='job' then
            insert into public.fleet_job_visits(tracker_id,staff_user_id,appointment_id,tracker_name,location_label,arrived_at)
            values(p.tracker_id,cfg.staff_user_id,(target->>'appointment_id')::uuid,tracker_name,target->>'label',started) returning id into visit_id;
            target=target||jsonb_build_object('visit_id',visit_id);
          end if;
          st.stable_stop=target; st.candidate_stop=null; st.uncertain=false;
        end if;
      else
        st.candidate_stop=null;
        if st.trip_id is null and coalesce(p.speed_mps,0)>1 then
          insert into public.fleet_job_trips(tracker_id,staff_user_id,tracker_name,origin_label,departed_at,last_observed_at,confirmed,signal_gaps)
          values(p.tracker_id,cfg.staff_user_id,tracker_name,'Tracking began away from a confirmed stop',p.recorded_at,p.recorded_at,true,case when st.uncertain and not bad_step then 1 else 0 end) returning id into st.trip_id;
        end if;
      end if;
    end if;

    if st.trip_id is not null then
      select * into trip from public.fleet_job_trips where id=st.trip_id;
      sample=jsonb_build_object('at',p.recorded_at,'lat',p.latitude,'lng',p.longitude,'gap',bad_step);
      update public.fleet_job_trips set last_observed_at=p.recorded_at,
        observed_distance_m=observed_distance_m+case when not bad_step and gap>0 and st.last_at>=departed_at and (coalesce(p.speed_mps,0)>1 or coalesce(st.speed_mps,0)>1) then coalesce(step,0) else 0 end,
        signal_gaps=signal_gaps+case when bad_step then 1 else 0 end,
        route=case when jsonb_array_length(route)<2000 and (jsonb_array_length(route)=0 or bad_step or p.recorded_at-(route->-1->>'at')::timestamptz>=interval '15 seconds') then route||jsonb_build_array(sample) else route end,
        route_truncated=route_truncated or jsonb_array_length(route)>=2000
      where id=st.trip_id;
    end if;
    update public.fleet_dispatch_state set last_at=p.recorded_at,latitude=p.latitude,longitude=p.longitude,speed_mps=p.speed_mps,stable_stop=st.stable_stop,candidate_stop=st.candidate_stop,trip_id=st.trip_id,uncertain=st.uncertain where tracker_id=p.tracker_id;
  end loop;
  return null;
end;
$$;

create or replace function public.set_fleet_vehicle_driver(p_tracker_id uuid,p_staff_user_id uuid,p_base_tracker_id uuid default null)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare current_assignment public.fleet_dispatch_tracking; base public.fleet_dispatch_tracking;
begin
  -- Serialize driver moves, including two admins changing different vehicles.
  perform pg_advisory_xact_lock(hashtext('fleet-vehicle-driver'));
  if not exists(select 1 from public.fleet_trackers where id=p_tracker_id and enabled)
    or (p_staff_user_id is not null and not exists(select 1 from public.staff_users where id=p_staff_user_id and is_active))
    then raise exception 'Active vehicle and technician required' using errcode='22023'; end if;
  select * into current_assignment from public.fleet_dispatch_tracking where tracker_id=p_tracker_id;
  if current_assignment.staff_user_id is not distinct from p_staff_user_id then return; end if;
  if current_assignment.tracker_id is null then
    select * into base from public.fleet_dispatch_tracking where tracker_id=p_base_tracker_id;
    if not found then raise exception 'Saved vehicle base required' using errcode='22023'; end if;
  end if;
  -- The UI explains this move. One technician cannot drive two vehicles at once.
  update public.fleet_dispatch_tracking set staff_user_id=null where staff_user_id=p_staff_user_id and tracker_id<>p_tracker_id;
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

-- Harry previews use the same assignment engine, with an atomic stale-state check.
create function public.set_fleet_vehicle_driver_checked(
  p_tracker_id uuid, p_staff_user_id uuid, p_base_tracker_id uuid, p_expected_assignments jsonb
) returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('fleet-vehicle-driver'));
  if p_expected_assignments is null or jsonb_typeof(p_expected_assignments)<>'array' then
    raise exception 'Assignment snapshot required' using errcode='22023';
  end if;
  if (select count(*) from public.fleet_dispatch_tracking) <> jsonb_array_length(p_expected_assignments)
    or exists (
      select 1 from jsonb_to_recordset(p_expected_assignments) as e(tracker_id uuid,staff_user_id uuid,enabled_at timestamptz)
      full join public.fleet_dispatch_tracking c using(tracker_id)
      where e.tracker_id is null or c.tracker_id is null
        or c.staff_user_id is distinct from e.staff_user_id or c.enabled_at is distinct from e.enabled_at
    ) then raise exception 'Vehicle assignments changed' using errcode='40001'; end if;
  perform public.set_fleet_vehicle_driver(p_tracker_id,p_staff_user_id,p_base_tracker_id);
end;
$$;
revoke all on function public.set_fleet_vehicle_driver_checked(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_fleet_vehicle_driver_checked(uuid,uuid,uuid,jsonb) to service_role;
