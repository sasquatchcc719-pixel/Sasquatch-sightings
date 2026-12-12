create table public.harry_dashboard_snapshots (
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  section text not null check (section in ('rules', 'activity')),
  observed_at timestamptz not null,
  synced_at timestamptz not null default clock_timestamp(),
  payload jsonb not null,
  primary key (owner_user_id, section),
  check ((section = 'rules' and jsonb_typeof(payload) = 'array') or
         (section = 'activity' and jsonb_typeof(payload) = 'object'))
);

alter table public.harry_dashboard_snapshots enable row level security;
revoke all on public.harry_dashboard_snapshots from public, anon, authenticated;
grant select, insert, update on public.harry_dashboard_snapshots to service_role;

create function public.save_harry_dashboard_snapshot(
  p_owner uuid, p_section text, p_observed_at timestamptz, p_payload jsonb
)
returns timestamptz
language sql
security invoker
set search_path = ''
as $$
  insert into public.harry_dashboard_snapshots as snapshot
    (owner_user_id, section, observed_at, payload)
  values (p_owner, p_section, p_observed_at, p_payload)
  on conflict (owner_user_id, section) do update
    set observed_at = excluded.observed_at,
        synced_at = excluded.synced_at,
        payload = excluded.payload
    where snapshot.observed_at < excluded.observed_at
  returning synced_at;
$$;

revoke execute on function public.save_harry_dashboard_snapshot(uuid, text, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_harry_dashboard_snapshot(uuid, text, timestamptz, jsonb)
  to service_role;
