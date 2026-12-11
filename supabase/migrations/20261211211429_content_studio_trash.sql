alter table public.ops_daily_edits
  add column studio_deleted_at timestamptz,
  add column studio_service_dates date[] not null default array[]::date[],
  add constraint studio_trash_requires_named_project
    check (studio_deleted_at is null or (service_date is null and status not in ('queued', 'processing')));
