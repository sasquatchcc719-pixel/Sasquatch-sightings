create table public.ops_qwen_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  token_digest text not null unique check (token_digest ~ '^[0-9a-f]{64}$'),
  last_seen_at timestamptz,
  revoked_at timestamptz
);
create unique index ops_qwen_one_device_per_owner
  on public.ops_qwen_devices(owner_id) where revoked_at is null;

create table public.ops_qwen_jobs (
  id uuid primary key,
  device_id uuid not null references public.ops_qwen_devices(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'cancelled')),
  request_ciphertext text check (length(request_ciphertext) <= 115000),
  response_ciphertext text check (length(response_ciphertext) <= 550000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '4 minutes')
);
create index ops_qwen_next_job on public.ops_qwen_jobs(device_id, state, created_at);
create index ops_qwen_expiry on public.ops_qwen_jobs(expires_at);
alter table public.ops_qwen_devices enable row level security;
alter table public.ops_qwen_jobs enable row level security;
revoke all on public.ops_qwen_devices, public.ops_qwen_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.ops_qwen_devices, public.ops_qwen_jobs to service_role;

create function public.claim_qwen_job(p_device uuid)
returns table (id uuid, request_ciphertext text)
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.ops_qwen_devices d
    where d.id = p_device and d.revoked_at is null
  ) then
    return;
  end if;
  update public.ops_qwen_devices d
    set last_seen_at = now()
    where d.id = p_device and (d.last_seen_at is null or d.last_seen_at < now() - interval '25 seconds');
  delete from public.ops_qwen_jobs j where j.expires_at <= now();
  return query
    with pending_job as (
      select j.id from public.ops_qwen_jobs j
      where j.device_id = p_device and j.state = 'queued'
      order by j.created_at, j.id
      limit 1
      for update skip locked
    )
    update public.ops_qwen_jobs j set state = 'running'
    from pending_job p
    where j.id = p.id
    returning j.id, j.request_ciphertext;
end;
$$;
revoke all on function public.claim_qwen_job(uuid) from public, anon, authenticated;
grant execute on function public.claim_qwen_job(uuid) to service_role;
