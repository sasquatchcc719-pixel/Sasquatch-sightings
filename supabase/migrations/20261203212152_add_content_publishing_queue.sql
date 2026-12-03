create table public.content_publishing_destinations (
  channel text primary key check (channel in ('google_business','facebook','instagram','youtube','tiktok','linkedin','snapchat','x','eighth')),
  revision uuid not null default gen_random_uuid(),
  channel_label text not null,
  account_id text not null,
  account_label text not null,
  composer_url text not null,
  connector text not null check (connector in ('manual','api')),
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);

create table public.content_publishing_drafts (
  id uuid primary key default gen_random_uuid(),
  revision uuid not null default gen_random_uuid(),
  version integer not null default 0,
  test_mode boolean not null default false,
  channel text not null check (channel in ('google_business','facebook','instagram','youtube','tiktok','linkedin','snapchat','x','eighth')),
  source_date date not null,
  source_revision uuid not null,
  media_path text not null,
  media_kind text not null check (media_kind in ('photo','video')),
  destination jsonb,
  caption text not null check (char_length(caption) between 1 and 5000),
  title text not null check (char_length(title) <= 100),
  link text,
  visibility text not null check (visibility in ('public','private')),
  status text not null default 'draft' check (status in ('draft','approved','scheduled','sending','processing','live','private','manual','failed','uncertain','held')),
  approved_by uuid,
  approved_revision uuid,
  approved_at timestamptz,
  scheduled_at timestamptz,
  attempted_at timestamptz,
  next_check_at timestamptz,
  provider_data jsonb not null default '{}',
  platform_id text,
  permalink text,
  message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (test_mode, source_date, source_revision, channel),
  check ((approved_by is null) = (approved_at is null)),
  check ((approved_by is null) = (approved_revision is null)),
  check (approved_revision is null or approved_revision = revision),
  check (not test_mode or visibility = 'private'),
  check (status not in ('live','private') or platform_id is not null),
  check (status not in ('approved','scheduled','sending','processing','live','private','manual','uncertain') or approved_revision is not null),
  check (status <> 'scheduled' or scheduled_at is not null)
);

create index content_publishing_due on public.content_publishing_drafts (scheduled_at)
where status = 'scheduled';
create index content_publishing_check on public.content_publishing_drafts (next_check_at)
where status in ('sending','processing','uncertain');

alter table public.content_publishing_drafts enable row level security;
alter table public.content_publishing_destinations enable row level security;
revoke all on public.content_publishing_drafts, public.content_publishing_destinations from public, anon, authenticated, service_role;
grant select, insert, update on public.content_publishing_drafts, public.content_publishing_destinations to service_role;

create table public.content_publishing_authorizations (
  provider text primary key check (provider in ('google_business','youtube','meta')),
  ciphertext text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);

alter table public.content_publishing_authorizations enable row level security;
revoke all on public.content_publishing_authorizations from public, anon, authenticated, service_role;
grant select, insert, update on public.content_publishing_authorizations to service_role;
