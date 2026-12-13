alter table public.harry_routine_calendars add column coverage_note text;

create function public.merge_harry_snapshot_items(
  incoming jsonb, saved jsonb, item_limit integer
)
returns jsonb
language sql immutable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(item order by source, position), '[]'::jsonb)
  from (
    select item, source, position
    from (
      select distinct on (item->>'id') item, source, position
      from (
        select item, 0 as source, position
        from jsonb_array_elements(incoming) with ordinality as items(item, position)
        union all
        select item, 1 as source, position
        from jsonb_array_elements(saved) with ordinality as items(item, position)
      ) candidates
      order by item->>'id', source, position
    ) chosen
    order by source, position
    limit item_limit
  ) limited
$$;

create function public.save_harry_routine_calendar(
  p_owner uuid, p_observed_at timestamptz, p_routines jsonb, p_coverage_note text
)
returns timestamptz
language sql security invoker set search_path = ''
as $$
  insert into public.harry_routine_calendars as calendar
    (owner_user_id, observed_at, routines, coverage_note)
  values (p_owner, p_observed_at, p_routines, p_coverage_note)
  on conflict (owner_user_id) do update
    set observed_at = excluded.observed_at,
        synced_at = excluded.synced_at,
        routines = case when p_coverage_note is null then excluded.routines
          else public.merge_harry_snapshot_items(excluded.routines, calendar.routines, 100) end,
        coverage_note = excluded.coverage_note
    where calendar.observed_at < excluded.observed_at
  returning synced_at
$$;

create function public.save_harry_activity_coverage(
  p_owner uuid, p_observed_at timestamptz, p_activity jsonb, p_coverage_note text
)
returns timestamptz
language sql security invoker set search_path = ''
as $$
  insert into public.harry_dashboard_snapshots as snapshot
    (owner_user_id, section, observed_at, payload)
  values (p_owner, 'activity', p_observed_at,
    '{"attention":[],"work":[],"runs":[]}'::jsonb || p_activity ||
    jsonb_build_object('coverageNote', p_coverage_note))
  on conflict (owner_user_id, section) do update
    set observed_at = excluded.observed_at,
        synced_at = excluded.synced_at,
        payload = snapshot.payload || p_activity || jsonb_build_object(
          'runs', public.merge_harry_snapshot_items(
            coalesce(p_activity->'runs', '[]'::jsonb),
            coalesce(snapshot.payload->'runs', '[]'::jsonb),
            200),
          'coverageNote', p_coverage_note)
    where snapshot.observed_at < excluded.observed_at
  returning synced_at
$$;

revoke execute on function public.merge_harry_snapshot_items(jsonb, jsonb, integer),
  public.save_harry_routine_calendar(uuid, timestamptz, jsonb, text),
  public.save_harry_activity_coverage(uuid, timestamptz, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.merge_harry_snapshot_items(jsonb, jsonb, integer),
  public.save_harry_routine_calendar(uuid, timestamptz, jsonb, text),
  public.save_harry_activity_coverage(uuid, timestamptz, jsonb, text)
  to service_role;
