alter table public.ops_daily_edits
  add column id uuid not null default gen_random_uuid(),
  add column project_title text,
  drop constraint ops_daily_edits_pkey,
  alter column service_date drop not null,
  add primary key (id),
  add unique (service_date),
  add unique (revision),
  add check ((service_date is null) = (project_title is not null)),
  add check (char_length(btrim(project_title)) between 1 and 100);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'content-studio-inputs', 'content-studio-inputs', false, 50000000,
  array['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp']
);

create or replace function public.allocate_daily_edit_music(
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
  where service_date is not distinct from p_service_date
    and revision = p_revision
    and version = p_version
    and status = 'processing'
    and not remove_music
  returning music_slot;
$$;
