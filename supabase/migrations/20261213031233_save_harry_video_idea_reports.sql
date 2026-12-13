create table public.harry_video_idea_reports (
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  routine_id text not null,
  scheduled_for timestamptz not null,
  report_day date generated always as ((scheduled_for at time zone 'America/Denver')::date) stored,
  observed_at timestamptz not null check (observed_at >= scheduled_for),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  primary key (owner_user_id, report_day, routine_id)
);

alter table public.harry_video_idea_reports enable row level security;
revoke all on public.harry_video_idea_reports from public, anon, authenticated;
grant select, insert, update on public.harry_video_idea_reports to service_role;

create function public.save_harry_video_idea_report(
  p_owner uuid, p_routine_id text, p_scheduled_for timestamptz,
  p_observed_at timestamptz, p_payload jsonb
)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.harry_routine_calendars as calendar
    cross join lateral jsonb_array_elements(calendar.routines) as routine
    where calendar.owner_user_id = p_owner and routine->>'id' = p_routine_id
  ) then
    raise exception 'The routine must be saved in this owner''s Routine Calendar.';
  end if;

  insert into public.harry_video_idea_reports as report
    (owner_user_id, routine_id, scheduled_for, observed_at, payload)
  values (p_owner, p_routine_id, p_scheduled_for, p_observed_at, p_payload)
  on conflict (owner_user_id, report_day, routine_id) do update
    set scheduled_for = excluded.scheduled_for,
        observed_at = excluded.observed_at,
        payload = excluded.payload
    where report.observed_at < excluded.observed_at;

  return found;
end
$$;

revoke execute on function public.save_harry_video_idea_report(uuid, text, timestamptz, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_harry_video_idea_report(uuid, text, timestamptz, timestamptz, jsonb)
  to service_role;
