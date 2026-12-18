create table public.property_weather_history (
  observed_minute bigint primary key,
  observed_at timestamptz not null,
  weather jsonb not null check (jsonb_typeof(weather) = 'object')
);
create index property_weather_history_observed_at on public.property_weather_history(observed_at);
alter table public.property_weather_history enable row level security;
revoke all on public.property_weather_history from public, anon, authenticated, service_role;
grant select on public.property_weather_history to service_role;

create or replace function public.ingest_property_weather(p_observed_at timestamptz, p_readings jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare changed integer;
begin
  if p_observed_at is null or p_observed_at > clock_timestamp() + interval '1 minute'
    or p_observed_at < clock_timestamp() - interval '24 hours'
    or p_readings is null or jsonb_typeof(p_readings) <> 'object'
    or jsonb_typeof(p_readings->'weather') is distinct from 'object' then
    raise exception 'Invalid weather observation';
  end if;
  insert into public.property_weather_latest(station_id, observed_at, received_at, readings)
  values ('shed-weather', p_observed_at, clock_timestamp(), p_readings)
  on conflict (station_id) do update set
    observed_at = excluded.observed_at,
    received_at = excluded.received_at,
    readings = excluded.readings
  where excluded.observed_at > property_weather_latest.observed_at;
  get diagnostics changed = row_count;
  if changed = 1 then
    insert into public.property_weather_history(observed_minute, observed_at, weather)
    values (floor(extract(epoch from p_observed_at) / 60)::bigint, p_observed_at, p_readings->'weather')
    on conflict (observed_minute) do nothing;
    delete from public.property_weather_history where observed_at < clock_timestamp() - interval '30 days';
  end if;
  return jsonb_build_object('ok', true, 'updated', changed = 1);
end;
$$;
revoke all on function public.ingest_property_weather(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_property_weather(timestamptz, jsonb) to service_role;

insert into public.property_weather_history(observed_minute, observed_at, weather)
select floor(extract(epoch from observed_at)/60)::bigint, observed_at, readings->'weather'
from public.property_weather_latest on conflict do nothing;
