-- Permanent hourly peaks, retaining the actual winning observation time.
create table public.property_uv_hourly (
  observed_hour bigint primary key,
  observed_at timestamptz not null,
  first_observed_at timestamptz not null,
  uv_index numeric not null check (uv_index between 0 and 30)
);
alter table public.property_uv_hourly enable row level security;
revoke all on public.property_uv_hourly from public, anon, authenticated, service_role;
grant select on public.property_uv_hourly to service_role;

create function public.archive_property_uv() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
declare uv numeric;
begin
  if tg_op = 'UPDATE' and new.observed_at <= old.observed_at then return new; end if;
  if jsonb_typeof(new.readings->'weather'->'uv_index') is distinct from 'number' then return new; end if;
  uv := (new.readings->'weather'->>'uv_index')::numeric;
  if uv < 0 or uv > 30 then return new; end if;
  insert into public.property_uv_hourly(observed_hour, observed_at, first_observed_at, uv_index)
  values (floor(extract(epoch from new.observed_at) / 3600)::bigint, new.observed_at, new.observed_at, uv)
  on conflict (observed_hour) do update set
    observed_at = case when excluded.uv_index > property_uv_hourly.uv_index
      or (excluded.uv_index = property_uv_hourly.uv_index and excluded.observed_at < property_uv_hourly.observed_at)
      then excluded.observed_at else property_uv_hourly.observed_at end,
    first_observed_at = least(excluded.first_observed_at, property_uv_hourly.first_observed_at),
    uv_index = greatest(excluded.uv_index, property_uv_hourly.uv_index);
  return new;
end;
$$;
revoke all on function public.archive_property_uv() from public, anon, authenticated, service_role;
create trigger property_weather_archive_uv after insert or update on public.property_weather_latest
for each row execute function public.archive_property_uv();

-- Backfill only real, valid UV observations still present in the existing stores.
with real as (
  select observed_at, weather from public.property_weather_history
  union all
  select observed_at, readings->'weather' from public.property_weather_latest
), valid as (
  select observed_at, case when jsonb_typeof(weather->'uv_index') = 'number'
      then (weather->>'uv_index')::numeric end as uv_index,
    floor(extract(epoch from observed_at) / 3600)::bigint as observed_hour
  from real where jsonb_typeof(weather->'uv_index') = 'number'
), peaks as (
  select distinct on (observed_hour) observed_hour, observed_at, uv_index,
    min(observed_at) over (partition by observed_hour) as first_observed_at
  from valid where uv_index between 0 and 30
  order by observed_hour, uv_index desc, observed_at
)
insert into public.property_uv_hourly(observed_hour, observed_at, first_observed_at, uv_index)
select observed_hour, observed_at, first_observed_at, uv_index from peaks;

-- Hour/day/month groups always return the original peak timestamp, never a synthetic date.
create function public.read_property_uv_history(p_range text, p_now timestamptz)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  with selected as (
    select observed_at, uv_index,
      case when p_range in ('week', 'month') then observed_hour::text
        when p_range = 'year' then date_trunc('day', observed_at at time zone 'America/Denver')::text
        else date_trunc('month', observed_at at time zone 'America/Denver')::text end as bucket
    from public.property_uv_hourly
    where p_range in ('week', 'month', 'year', 'all')
      and observed_at <= p_now + interval '1 minute'
      and (p_range = 'all' or observed_at >= p_now - case p_range
        when 'week' then interval '7 days' when 'month' then interval '30 days'
        else interval '365 days' end)
  ), peaks as (
    select distinct on (bucket) observed_at, uv_index from selected
    order by bucket, uv_index desc, observed_at
  )
  select jsonb_build_object(
    'range', p_range,
    'sample_period', case when p_range in ('week', 'month') then 'hour' when p_range = 'year' then 'day' else 'month' end,
    'archive_started_at', (select min(first_observed_at) from public.property_uv_hourly where first_observed_at <= p_now + interval '1 minute'),
    'points', coalesce((select jsonb_agg(jsonb_build_object('observed_at', observed_at, 'uv_index', uv_index) order by observed_at) from peaks), '[]'::jsonb)
  );
$$;
revoke all on function public.read_property_uv_history(text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.read_property_uv_history(text, timestamptz) to service_role;
