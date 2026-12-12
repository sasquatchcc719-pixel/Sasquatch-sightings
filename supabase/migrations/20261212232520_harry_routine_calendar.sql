create table public.harry_routine_calendars (
  owner_user_id uuid primary key references auth.users(id) on delete cascade,
  observed_at timestamptz not null,
  synced_at timestamptz not null default clock_timestamp(),
  routines jsonb not null check (jsonb_typeof(routines) = 'array')
);

alter table public.harry_routine_calendars enable row level security;
revoke all on public.harry_routine_calendars from public, anon, authenticated;
grant select, insert, update on public.harry_routine_calendars to service_role;

create function public.save_harry_routine_calendar(
  p_owner uuid, p_observed_at timestamptz, p_routines jsonb
)
returns timestamptz
language sql
security invoker
set search_path = ''
as $$
  insert into public.harry_routine_calendars as calendar
    (owner_user_id, observed_at, routines)
  values (p_owner, p_observed_at, p_routines)
  on conflict (owner_user_id) do update
    set observed_at = excluded.observed_at,
        synced_at = excluded.synced_at,
        routines = excluded.routines
    where calendar.observed_at < excluded.observed_at
  returning synced_at;
$$;

revoke execute on function public.save_harry_routine_calendar(uuid, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_harry_routine_calendar(uuid, timestamptz, jsonb)
  to service_role;
