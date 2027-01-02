alter table public.tech_suggestions
  add column codex_state text check (codex_state in ('queued', 'running', 'ready', 'blocked', 'failed')),
  add column codex_attempts smallint not null default 0 check (codex_attempts between 0 and 2),
  add column codex_requested_at timestamptz,
  add column codex_lease uuid,
  add column codex_lease_until timestamptz,
  add column codex_summary text check (char_length(codex_summary) <= 3000),
  add column codex_patch text check (octet_length(codex_patch) <= 200000),
  add column codex_base text check (codex_base ~ '^[0-9a-f]{40}$'),
  add constraint tech_suggestions_codex_approved_only
    check (codex_state is null or (setting is null and status in ('approved', 'implemented'))),
  add constraint tech_suggestions_codex_request_time
    check ((codex_state is null) = (codex_requested_at is null)),
  add constraint tech_suggestions_codex_running_lease
    check ((codex_state is not distinct from 'running') = (codex_lease_until is not null)),
  add constraint tech_suggestions_codex_patch_ready
    check ((codex_state is not distinct from 'ready') = (codex_patch is not null and codex_base is not null));

create index tech_suggestions_codex_queue_idx on public.tech_suggestions (codex_requested_at, id)
  where status = 'approved' and codex_state in ('queued', 'running');

create function public.claim_tech_suggestion_codex_job(p_submitter uuid)
returns table (id uuid, screen text, message text, lease uuid)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  update public.tech_suggestions s
     set codex_state = 'failed',
         codex_lease_until = null,
         codex_summary = 'The Codex run did not report back after two attempts. You can retry it.'
   where s.submitter_user_id = p_submitter
     and s.status = 'approved'
     and s.codex_state = 'running'
     and s.codex_attempts >= 2
     and s.codex_lease_until <= now();

  return query
    with next_job as (
      select s.id
        from public.tech_suggestions s
       where s.submitter_user_id = p_submitter
         and s.status = 'approved'
         and s.codex_attempts < 2
         and (s.codex_state = 'queued' or
             (s.codex_state = 'running' and s.codex_lease_until <= now()))
       order by s.codex_requested_at, s.id
       limit 1
       for update skip locked
    )
    update public.tech_suggestions s
       set codex_state = 'running',
           codex_attempts = s.codex_attempts + 1,
           codex_lease = gen_random_uuid(),
           codex_lease_until = now() + interval '20 minutes'
      from next_job j
     where s.id = j.id
    returning s.id, s.screen, s.message, s.codex_lease;
end;
$$;

revoke all on function public.claim_tech_suggestion_codex_job(uuid) from public, anon, authenticated, service_role;
grant execute on function public.claim_tech_suggestion_codex_job(uuid) to service_role;
