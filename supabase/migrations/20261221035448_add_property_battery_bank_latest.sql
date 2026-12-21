create table public.property_battery_bank_latest (
  station_id text primary key check (station_id = 'shed-battery-bank'),
  observed_at timestamptz not null,
  received_at timestamptz not null default now(),
  readings jsonb not null check (jsonb_typeof(readings) = 'object')
);
alter table public.property_battery_bank_latest enable row level security;
revoke all on public.property_battery_bank_latest from public, anon, authenticated, service_role;
grant select on public.property_battery_bank_latest to service_role;

create function public.ingest_property_battery_bank(p_observed_at timestamptz, p_readings jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare changed integer;
begin
  if p_observed_at is null or p_observed_at > clock_timestamp() + interval '1 minute'
    or p_observed_at < clock_timestamp() - interval '24 hours'
    or p_readings is null or jsonb_typeof(p_readings) <> 'object' then
    raise exception 'Invalid battery bank observation';
  end if;
  insert into public.property_battery_bank_latest(station_id, observed_at, received_at, readings)
  values ('shed-battery-bank', p_observed_at, clock_timestamp(), p_readings)
  on conflict (station_id) do update set
    observed_at = excluded.observed_at,
    received_at = excluded.received_at,
    readings = excluded.readings
  where excluded.observed_at > property_battery_bank_latest.observed_at;
  get diagnostics changed = row_count;
  return jsonb_build_object('ok', true, 'updated', changed = 1);
end;
$$;
revoke all on function public.ingest_property_battery_bank(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_property_battery_bank(timestamptz, jsonb) to service_role;
