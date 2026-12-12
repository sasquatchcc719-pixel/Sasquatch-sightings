-- SIM7670G CGPSINFO provides a valid fix but no satellite count.
-- Keep explicit weak-fix rejection and every assignment, freshness and trip check.
CREATE OR REPLACE FUNCTION public.close_customer_arrival_from_gps()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  update public.customer_arrival_links l set closed_reason = 'arrived'
  where l.closed_reason is null and l.started_at > now() - interval '2 hours'
    and exists (
      select 1 from arrival_points p
      where p.tracker_id = l.tracker_id
        and p.recorded_at between l.started_at and now() + interval '5 seconds'
        and p.speed_mps <= 2.5 and (p.satellites is null or p.satellites >= 4)
        and public.fleet_distance_m(p.latitude, p.longitude, l.destination_lat, l.destination_lng) <= 75
    );
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.open_customer_arrival_link(p_appointment_id uuid, p_started_at timestamp with time zone, p_address_id uuid, p_customer_id uuid, p_lat double precision, p_lng double precision, p_token_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  job public.ops_appointments;
  tracker record;
  was_arrived boolean;
begin
  select * into job from public.ops_appointments where id = p_appointment_id for no key update;
  if not found or job.status is distinct from 'on_my_way' or job.parked_at is not null
    or job.on_my_way_at is distinct from p_started_at or p_started_at is null
    or p_started_at not between now() - interval '2 hours' and now()
    or job.service_address_id is distinct from p_address_id or p_address_id is null
    or job.customer_id is distinct from p_customer_id
    or job.appointment_date is distinct from (now() at time zone 'America/Denver')::date
    or job.arrived_at >= p_started_at or job.job_started_at >= p_started_at
  then return false; end if;

  select cfg.tracker_id, cfg.enabled_at
  into tracker
  from public.fleet_dispatch_tracking cfg
  join public.staff_users s on s.id = cfg.staff_user_id and s.is_active
  join public.fleet_trackers t on t.id = cfg.tracker_id and t.enabled
  where job.assigned_staff_user_id in (s.id, s.user_id)
    and cfg.enabled_at <= p_started_at
  limit 1;
  if not found or exists (
    select 1 from public.fleet_dispatch_tracking cfg
    join public.staff_users s on s.id = cfg.staff_user_id and s.is_active
    join public.fleet_trackers t on t.id = cfg.tracker_id and t.enabled
    where job.assigned_staff_user_id in (s.id, s.user_id)
      and cfg.tracker_id <> tracker.tracker_id
  ) then return false; end if;

  select exists (
    select 1 from public.fleet_job_visits v
    where v.appointment_id = job.id and v.tracker_id = tracker.tracker_id
      and v.arrived_at >= p_started_at
  ) or exists (
    select 1 from public.fleet_tracker_points p
    where p.tracker_id = tracker.tracker_id and p.recorded_at between p_started_at and now() + interval '5 seconds'
      and p.speed_mps <= 2.5 and (p.satellites is null or p.satellites >= 4)
      and public.fleet_distance_m(p.latitude, p.longitude, p_lat, p_lng) <= 75
  ) into was_arrived;

  if was_arrived then return false; end if;
  insert into public.customer_arrival_links
    (appointment_id, tracker_id, tracker_assigned_at, token_hash, started_at, destination_lat, destination_lng)
  values (job.id, tracker.tracker_id, tracker.enabled_at, p_token_hash, p_started_at, p_lat, p_lng)
  on conflict (appointment_id) do update set
    tracker_id = excluded.tracker_id,
    tracker_assigned_at = excluded.tracker_assigned_at,
    token_hash = excluded.token_hash,
    started_at = excluded.started_at,
    destination_lat = excluded.destination_lat,
    destination_lng = excluded.destination_lng,
    closed_reason = null
  where customer_arrival_links.started_at < excluded.started_at;
  return exists (
    select 1 from public.customer_arrival_links l
    where l.appointment_id = job.id and l.token_hash = p_token_hash
      and l.tracker_id = tracker.tracker_id and l.tracker_assigned_at = tracker.enabled_at
      and l.closed_reason is null
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_customer_arrival_link(p_token_hash text)
 RETURNS TABLE(status text, latitude double precision, longitude double precision, destination_lat double precision, destination_lng double precision, technician_first_name text, technician_photo_url text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with trip as (
    select l.destination_lat, l.destination_lng, t.latitude, t.longitude,
      split_part(ltrim(s.display_name), ' ', 1) as first_name, s.profile_image_url,
      case
        when l.closed_reason = 'arrived' then 'arrived'
        when l.closed_reason is not null or l.started_at <= now() - interval '2 hours'
          or a.status is distinct from 'on_my_way' or a.on_my_way_at is distinct from l.started_at
          or a.parked_at is not null or cfg.enabled_at is distinct from l.tracker_assigned_at
          or exists (
            select 1 from public.customer_arrival_links newer
            where newer.tracker_id = l.tracker_id and newer.appointment_id <> l.appointment_id
              and newer.started_at >= l.started_at
          )
          or not coalesce(t.enabled and s.is_active and a.assigned_staff_user_id in (s.id, s.user_id), false)
        then 'ended'
        when exists (
          select 1 from public.fleet_job_visits v
          where v.appointment_id = l.appointment_id and v.tracker_id = l.tracker_id and v.arrived_at >= l.started_at
        ) or exists (
          -- Covers GPS arriving in the same transaction window as link creation.
          select 1 from public.fleet_tracker_points p
          where p.tracker_id = l.tracker_id and p.recorded_at between l.started_at and now() + interval '5 seconds'
            and p.speed_mps <= 2.5 and (p.satellites is null or p.satellites >= 4)
            and public.fleet_distance_m(p.latitude, p.longitude, l.destination_lat, l.destination_lng) <= 75
        ) then 'arrived'
        when t.gps_fix and t.last_seen_at >= now() - interval '45 seconds'
          and t.gps_at between greatest(l.started_at, now() - interval '30 seconds') and now() + interval '5 seconds'
          and t.latitude is not null and t.longitude is not null
          and (t.latitude <> 0 or t.longitude <> 0)
          and (t.satellites is null or t.satellites >= 4)
        then 'en_route' else 'waiting' end as status
    from public.customer_arrival_links l
    join public.ops_appointments a on a.id = l.appointment_id
    left join public.fleet_dispatch_tracking cfg on cfg.tracker_id = l.tracker_id
    left join public.staff_users s on s.id = cfg.staff_user_id
    left join public.fleet_trackers t on t.id = l.tracker_id
    where l.token_hash = p_token_hash
  )
  select status,
    case when status = 'en_route' then latitude end,
    case when status = 'en_route' then longitude end,
    case when status = 'en_route' then destination_lat end,
    case when status = 'en_route' then destination_lng end,
    case when status in ('en_route', 'waiting') then first_name end,
    case when status in ('en_route', 'waiting') then profile_image_url end
  from trip;
$function$;
