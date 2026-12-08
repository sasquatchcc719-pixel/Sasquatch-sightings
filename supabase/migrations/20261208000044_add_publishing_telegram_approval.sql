create table public.content_publishing_telegram_reviews (
  id uuid primary key default gen_random_uuid(),
  request_key text not null,
  attempt integer not null default 0 check (attempt >= 0),
  owner_id uuid not null,
  test_mode boolean not null,
  purpose text not null default 'approve_publishing_drafts'
    check (purpose = 'approve_publishing_drafts'),
  items jsonb not null check (
    case when jsonb_typeof(items) = 'array' then
      jsonb_array_length(items) = 2
      and coalesce(items->0->>'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and coalesce(items->1->>'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    else false end
  ),
  telegram_chat_id bigint not null check (telegram_chat_id > 0),
  telegram_user_id bigint not null check (telegram_user_id > 0),
  telegram_message_id bigint check (telegram_message_id > 0),
  status text not null default 'sending' check (
    status in ('sending', 'pending', 'approved', 'declined', 'expired', 'stale', 'delivery_failed')
  ),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  decided_at timestamptz,
  decided_callback_id text,
  decided_by_telegram_user_id bigint,
  unique (request_key, attempt)
);

create unique index content_publishing_telegram_reviews_pending_key
  on public.content_publishing_telegram_reviews (request_key)
  where status in ('sending', 'pending');

alter table public.content_publishing_telegram_reviews enable row level security;
revoke all on public.content_publishing_telegram_reviews from public, anon, authenticated, service_role;
grant select, insert, update on public.content_publishing_telegram_reviews to service_role;

create function public.publishing_telegram_owner() returns uuid
language sql stable security invoker set search_path = '' as $$
  select (array_agg(distinct staff.user_id))[1]
  from public.staff_users as staff
  join public.mcp_authorized_users as grant_row on grant_row.user_id = staff.user_id
  where staff.role = 'owner'
    and staff.is_active is true
    and grant_row.revoked_at is null
    and 'content:publish' = any(grant_row.scopes)
  having count(distinct staff.user_id) = 1
$$;

revoke all on function public.publishing_telegram_owner() from public, anon, authenticated, service_role;
grant execute on function public.publishing_telegram_owner() to service_role;

create function public.resolve_publishing_telegram_review(
  p_id uuid,
  p_chat_id bigint,
  p_user_id bigint,
  p_message_id bigint,
  p_callback_id text,
  p_decision text
) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  review public.content_publishing_telegram_reviews%rowtype;
  draft public.content_publishing_drafts%rowtype;
  item jsonb;
  outcome text;
  decision_time timestamptz;
  approved_count integer;
begin
  if coalesce(p_decision, '') not in ('approve', 'decline', 'stale')
    or nullif(btrim(p_callback_id), '') is null
    or p_message_id is null or p_message_id <= 0 then
    return 'invalid';
  end if;

  select * into review from public.content_publishing_telegram_reviews
  where id = p_id for update;

  if not found
    or review.purpose <> 'approve_publishing_drafts'
    or review.telegram_chat_id is distinct from p_chat_id
    or review.telegram_user_id is distinct from p_user_id
    or (review.telegram_message_id is not null and review.telegram_message_id is distinct from p_message_id) then
    return 'invalid';
  end if;
  if review.status = 'sending' then
    return 'not_ready';
  end if;
  if review.status <> 'pending' then
    return 'already_handled';
  end if;
  if review.telegram_message_id is null then
    return 'invalid';
  end if;

  outcome := case p_decision when 'approve' then 'approved' when 'decline' then 'declined' else 'stale' end;

  if review.expires_at <= clock_timestamp() then
    outcome := 'expired';
  else
    perform 1 from public.staff_users
    where user_id = review.owner_id and role = 'owner' and is_active is true
    for share;
    if not found then
      outcome := 'stale';
    end if;
  end if;

  if outcome = 'approved' then
    -- Lock overlapping bundles in draft ID order, then lock their destinations.
    if (review.items->0->>'id')::uuid = (review.items->1->>'id')::uuid
      or review.items->0->>'channel' is not distinct from review.items->1->>'channel' then
      outcome := 'stale';
    else
      for item in
        select value from jsonb_array_elements(review.items)
        order by (value->>'id')::uuid
      loop
        select * into draft from public.content_publishing_drafts
        where id = (item->>'id')::uuid for update;

        if not found
          or draft.status <> 'draft'
          or draft.approved_revision is not null
          or draft.scheduled_at is not null
          or draft.attempted_at is not null
          or draft.test_mode is distinct from review.test_mode
          or draft.revision::text is distinct from item->>'revision'
          or draft.channel is distinct from item->>'channel'
          or draft.destination is null
          or draft.destination is distinct from item->'destination'
          or draft.media_path is distinct from item->>'mediaPath'
          or draft.media_kind is distinct from item->>'mediaKind'
          or draft.title is distinct from item->>'title'
          or draft.caption is distinct from item->>'caption'
          or draft.link is distinct from item->>'link'
          or (review.test_mode and draft.destination->>'mode' is distinct from 'mock') then
          outcome := 'stale';
          exit;
        end if;
      end loop;
    end if;
  end if;

  if outcome = 'approved' and not review.test_mode then
    for item in select value from jsonb_array_elements(review.items) order by value->>'channel'
    loop
      perform 1 from public.content_publishing_destinations
      where channel = item->>'channel'
        and revision::text = item#>>'{destination,revision}'
        and account_id = item#>>'{destination,accountId}'
      for share;
      if not found then
        outcome := 'stale';
        exit;
      end if;
    end loop;
  end if;

  decision_time := clock_timestamp();
  if review.expires_at <= decision_time then
    outcome := 'expired';
  end if;

  if outcome = 'approved' then
    update public.content_publishing_drafts
    set status = 'approved', approved_by = review.owner_id,
        approved_revision = revision, approved_at = decision_time,
        version = version + 1, updated_at = decision_time
    where id in ((review.items->0->>'id')::uuid, (review.items->1->>'id')::uuid)
      and (select public.publishing_telegram_owner()) = review.owner_id;
    get diagnostics approved_count = row_count;
    if approved_count = 0 then
      outcome := 'stale';
    elsif approved_count <> 2 then
      raise exception 'Expected to approve both publishing drafts';
    end if;
  elsif outcome = 'declined' and public.publishing_telegram_owner() is distinct from review.owner_id then
    outcome := 'stale';
  end if;

  update public.content_publishing_telegram_reviews
  set status = outcome, decided_at = decision_time,
      decided_callback_id = p_callback_id, decided_by_telegram_user_id = p_user_id
  where id = p_id;

  return outcome;
end;
$$;

revoke all on function public.resolve_publishing_telegram_review(uuid, bigint, bigint, bigint, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.resolve_publishing_telegram_review(uuid, bigint, bigint, bigint, text, text)
  to service_role;
