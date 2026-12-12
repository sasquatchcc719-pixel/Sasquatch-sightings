create table public.finished_video_titles (
  video_key text primary key,
  title text not null check (char_length(btrim(title)) between 1 and 100)
);

alter table public.finished_video_titles enable row level security;
revoke all on table public.finished_video_titles from public, anon, authenticated;
grant select, insert, update on table public.finished_video_titles to service_role;
