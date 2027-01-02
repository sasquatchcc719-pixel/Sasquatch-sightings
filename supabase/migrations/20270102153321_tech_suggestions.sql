create table public.tech_suggestions (
  id uuid primary key,
  submitter_user_id uuid not null references auth.users (id),
  screen text not null check (char_length(screen) between 1 and 250),
  message text not null check (char_length(message) between 1 and 2000),
  setting text check (setting in ('compact_navigation', 'demo_unit_prices')),
  proposed_value boolean,
  status text not null default 'pending'
    check (status in ('pending', 'applied', 'approved', 'implemented', 'dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id),
  implemented_at timestamptz,
  implemented_by uuid references auth.users (id),
  telegram_sent_at timestamptz,
  check ((setting is null) = (proposed_value is null)),
  check ((status = 'pending') = (reviewed_at is null)),
  check ((reviewed_at is null) = (reviewed_by is null)),
  check ((status = 'implemented') = (implemented_at is not null)),
  check ((implemented_at is null) = (implemented_by is null)),
  check (status <> 'applied' or setting is not null),
  check (status not in ('approved', 'implemented') or setting is null)
);

create index tech_suggestions_applied_settings_idx on public.tech_suggestions
  (submitter_user_id, setting, reviewed_at desc, id desc) where status = 'applied';
create index tech_suggestions_inbox_idx on public.tech_suggestions
  (created_at desc, id desc);

alter table public.tech_suggestions enable row level security;
revoke all on table public.tech_suggestions from public, anon, authenticated, service_role;
grant select, insert, update on table public.tech_suggestions to service_role;
