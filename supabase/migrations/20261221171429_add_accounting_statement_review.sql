-- The existing user-wide business grant cannot distinguish OAuth clients.
-- Bind accounting access to one specific consent, user, client and company.
create table public.accounting_access (
  consent_id uuid primary key references auth.oauth_consents(id) on delete cascade,
  company text not null check (company ~ '^[a-f0-9]{64}$'),
  can_categorize boolean not null default false,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);
alter table public.accounting_access enable row level security;
revoke all on public.accounting_access from public, anon, authenticated, service_role;
create function public.can_review_books(p_user uuid, p_client uuid, p_company text, p_edit boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.accounting_access a
    join auth.oauth_consents c on c.id=a.consent_id
    join auth.oauth_clients cl on cl.id=c.client_id
    join public.staff_users s on s.user_id=c.user_id
    join public.mcp_authorized_users m on m.user_id=c.user_id
    where c.user_id=p_user and c.client_id=p_client and c.revoked_at is null
      and cl.deleted_at is null and a.revoked_at is null and a.company=p_company
      and s.role='owner' and s.is_active and m.revoked_at is null
      and 'business:read'=any(m.scopes)
      and (p_edit is false or a.can_categorize)
  )
$$;
revoke all on function public.can_review_books(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.can_review_books(uuid,uuid,text,boolean) to service_role;

-- Store normalized lines only. Original PDFs and unredacted CSVs stay on the owner's Mac.
create table public.accounting_statements (
  company text not null check (company ~ '^[a-f0-9]{64}$'),
  account text not null check(account in ('checking','card','savings')),
  starts date not null,
  ends date not null,
  opening_cents bigint not null,
  closing_cents bigint not null,
  source_hash text not null check (source_hash ~ '^[a-f0-9]{64}$'),
  lines jsonb not null check (jsonb_typeof(lines)='array' and jsonb_array_length(lines)<=3000),
  imported_at timestamptz not null default now(),
  check (ends >= starts and ends - starts <= 45),
  primary key(company, account, ends),
  unique(company, source_hash)
);
create table public.accounting_category_events (
  company text not null,
  proposal text not null check(proposal ~ '^[a-f0-9]{64}$'),
  phase text not null check(phase in ('attempt','verified','uncertain')),
  actor_id uuid not null,
  client_id uuid not null,
  purchase_id text not null,
  evidence jsonb not null,
  recorded_at timestamptz not null default now(),
  primary key(company,proposal,phase)
);
alter table public.accounting_statements enable row level security;
alter table public.accounting_category_events enable row level security;
revoke all on public.accounting_category_events, public.accounting_statements from public,anon,authenticated,service_role;
grant select,insert on public.accounting_category_events, public.accounting_statements to service_role;
