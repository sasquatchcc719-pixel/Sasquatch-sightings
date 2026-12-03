insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('daily-edits', 'daily-edits', false, 50000000, array['video/mp4', 'image/jpeg']);

create table public.ops_daily_edits (
  service_date date primary key,
  revision uuid not null default gen_random_uuid(),
  version integer not null default 0,
  status text not null check (status in ('queued', 'processing', 'review', 'approved', 'held', 'skipped', 'failed')),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  claim_expires_at timestamptz,
  revision_note text,
  layout_override text check (layout_override in ('framed', 'full')),
  remove_music boolean not null default false,
  plan jsonb,
  sources jsonb not null default '[]',
  artifact text,
  message text,
  approved_at timestamptz,
  approved_by uuid,
  posts jsonb not null default '{}',
  check ((status = 'processing') = (claim_expires_at is not null)),
  check ((status = 'approved') = (approved_at is not null and approved_by is not null)),
  check (status not in ('review', 'approved') or (artifact is not null and plan is not null))
);

create index ops_daily_edits_queue_idx on public.ops_daily_edits (requested_at)
where status in ('queued', 'processing');

alter table public.ops_daily_edits enable row level security;
revoke all on table public.ops_daily_edits from public, anon, authenticated, service_role;
grant select, insert, update on table public.ops_daily_edits to service_role;
