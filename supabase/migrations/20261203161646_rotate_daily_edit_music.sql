alter table public.ops_daily_edits
add column music_slot bigint check (music_slot > 0);

create sequence public.ops_daily_edit_music_order as bigint;
revoke all on sequence public.ops_daily_edit_music_order
from public, anon, authenticated, service_role;
grant usage on sequence public.ops_daily_edit_music_order to service_role;

create function public.allocate_daily_edit_music(
  p_service_date date,
  p_revision uuid,
  p_version integer
)
returns bigint
language sql
security invoker
set search_path = ''
as $$
  update public.ops_daily_edits
  set music_slot = coalesce(music_slot, nextval('public.ops_daily_edit_music_order'))
  where service_date = p_service_date
    and revision = p_revision
    and version = p_version
    and status = 'processing'
    and not remove_music
  returning music_slot;
$$;

revoke all on function public.allocate_daily_edit_music(date, uuid, integer)
from public, anon, authenticated, service_role;
grant execute on function public.allocate_daily_edit_music(date, uuid, integer)
to service_role;
