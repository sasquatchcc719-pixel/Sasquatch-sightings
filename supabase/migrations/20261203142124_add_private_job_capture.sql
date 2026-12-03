insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'job-capture',
  'job-capture',
  false,
  50000000,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
        'video/mp4', 'video/quicktime', 'video/webm']
);

create table public.ops_job_capture_permissions (
  appointment_id uuid primary key references public.ops_appointments(id) on delete cascade,
  confirmed_at timestamptz,
  confirmed_by uuid,
  check ((confirmed_at is null) = (confirmed_by is null))
);

alter table public.ops_job_capture_permissions enable row level security;
revoke all on table public.ops_job_capture_permissions from public, anon, authenticated;
grant select, insert, update on table public.ops_job_capture_permissions to service_role;
