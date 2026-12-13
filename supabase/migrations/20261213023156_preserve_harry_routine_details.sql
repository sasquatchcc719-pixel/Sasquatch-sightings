create or replace function public.save_harry_routine_calendar(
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
        routines = (
          select coalesce(jsonb_agg(
            case
              when item ? 'details' or stored.details is null then item
              else item || jsonb_build_object('details', stored.details)
            end order by position
          ), '[]'::jsonb)
          from jsonb_array_elements(
            case when p_coverage_note is null then excluded.routines
              else public.merge_harry_snapshot_items(excluded.routines, calendar.routines, 100)
            end
          ) with ordinality as updated(item, position)
          left join lateral (
            select previous->'details' as details
            from jsonb_array_elements(calendar.routines) as previous
            where previous->>'id' = item->>'id' and previous ? 'details'
            limit 1
          ) stored on true
        ),
        coverage_note = excluded.coverage_note
    where calendar.observed_at < excluded.observed_at
  returning synced_at
$$;
