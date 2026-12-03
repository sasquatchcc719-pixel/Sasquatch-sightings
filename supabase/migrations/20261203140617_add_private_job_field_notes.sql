create table public.ops_job_field_notes (
  appointment_id uuid primary key references public.ops_appointments(id) on delete cascade,
  note text not null check (char_length(note) <= 8000),
  updated_at timestamptz not null default now()
);

alter table public.ops_job_field_notes enable row level security;
revoke all on table public.ops_job_field_notes from public, anon, authenticated;
grant select, insert, update on table public.ops_job_field_notes to service_role;
