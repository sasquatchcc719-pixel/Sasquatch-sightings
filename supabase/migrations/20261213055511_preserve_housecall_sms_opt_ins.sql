create table public.ops_housecall_sms_opt_ins (
  customer_id uuid not null references public.ops_customers(id) on delete cascade,
  phone text not null check (phone ~ '^\+1[0-9]{10}$'),
  export_observed_at timestamptz not null,
  housecall_customer_id text not null check (btrim(housecall_customer_id) <> ''),
  archive_message_id text not null check (btrim(archive_message_id) <> ''),
  archive_sha256 text not null check (archive_sha256 ~ '^[0-9a-f]{64}$'),
  match_method text not null check (match_method in ('hcp_id_and_mobile', 'mobile_and_email')),
  recorded_at timestamptz not null default now(),
  primary key (customer_id, archive_sha256),
  unique (archive_sha256, housecall_customer_id)
);

comment on table public.ops_housecall_sms_opt_ins is
  'Historical Opted-in values from the Housecall Pro SMS marketing consent field. Export observations carry their own time and provenance, separately from current send authorization.';

alter table public.ops_housecall_sms_opt_ins enable row level security;
revoke all on table public.ops_housecall_sms_opt_ins from public, anon, authenticated, service_role;
grant select, insert on table public.ops_housecall_sms_opt_ins to service_role;
