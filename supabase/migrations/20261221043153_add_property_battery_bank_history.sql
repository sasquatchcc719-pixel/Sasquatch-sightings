-- Preserve one real observation per minute independently of the latest value.
create table public.property_battery_bank_history (
  minute_slot bigint primary key,
  observed_at timestamptz not null,
  soc_pct real not null check (soc_pct between 0 and 100),
  current_a real not null check (current_a between -500 and 500),
  voltage_v real not null check (voltage_v between 35 and 65),
  temperature_c real not null check (temperature_c between -50 and 100)
);
alter table public.property_battery_bank_history enable row level security;
revoke all on public.property_battery_bank_history from public, anon, authenticated, service_role;
grant select on public.property_battery_bank_history to service_role;

create function public.capture_property_battery_bank_history()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.property_battery_bank_history
    (minute_slot, observed_at, soc_pct, current_a, voltage_v, temperature_c)
  values (floor(extract(epoch from new.observed_at) / 60)::bigint, new.observed_at,
    (new.readings->>'soc_pct')::real, (new.readings->>'current_a')::real,
    (new.readings->>'voltage_v')::real, (new.readings->>'temperature_c')::real)
  on conflict (minute_slot) do nothing;
  return new;
end;
$$;
revoke all on function public.capture_property_battery_bank_history() from public, anon, authenticated, service_role;
create trigger archive_property_battery_bank
  after insert or update on public.property_battery_bank_latest
  for each row execute function public.capture_property_battery_bank_history();

-- Seed the single real reading already retained; do not invent earlier history.
insert into public.property_battery_bank_history
  (minute_slot, observed_at, soc_pct, current_a, voltage_v, temperature_c)
select floor(extract(epoch from observed_at) / 60)::bigint, observed_at,
  (readings->>'soc_pct')::real, (readings->>'current_a')::real,
  (readings->>'voltage_v')::real, (readings->>'temperature_c')::real
from public.property_battery_bank_latest
on conflict (minute_slot) do nothing;

create function public.read_property_battery_bank_history(p_hours integer, p_now timestamptz default now())
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare sample_minutes integer; result jsonb;
begin
  sample_minutes := case p_hours when 24 then 1 when 168 then 15 when 720 then 60 when 8760 then 360 else null end;
  if sample_minutes is null or p_now is null then raise exception 'Invalid battery history window'; end if;
  select jsonb_build_object(
    'hours', p_hours, 'sample_minutes', sample_minutes,
    'archive_started_at', (select observed_at from public.property_battery_bank_history order by minute_slot limit 1),
    'points', coalesce((
      select jsonb_agg(jsonb_build_object('observed_at', observed_at, 'soc_pct', soc_pct,
        'current_a', current_a, 'voltage_v', voltage_v, 'temperature_c', temperature_c) order by observed_at)
      from (
        select distinct on (floor(minute_slot::numeric / sample_minutes))
          observed_at, soc_pct, current_a, voltage_v, temperature_c
        from public.property_battery_bank_history
        where minute_slot >= floor(extract(epoch from (p_now - p_hours * interval '1 hour')) / 60)::bigint
          and observed_at >= p_now - p_hours * interval '1 hour' and observed_at <= p_now
        order by floor(minute_slot::numeric / sample_minutes), observed_at desc
      ) samples
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.read_property_battery_bank_history(integer, timestamptz) from public, anon, authenticated;
grant execute on function public.read_property_battery_bank_history(integer, timestamptz) to service_role;
