-- Evidence about existing booked payments, never instructions to run payroll.
create table public.payroll_funding_reconciliations (
  qb_entity text not null check (qb_entity in ('Purchase', 'Bill')),
  qb_transaction_id text not null check (length(qb_transaction_id) between 1 and 100),
  check_date date not null,
  txn_date date not null,
  expected_total numeric(12,2) not null check (expected_total > 0),
  expected_sync_token text not null check (length(expected_sync_token) > 0),
  replaced_wages numeric(12,2) not null default 0 check (replaced_wages >= 0),
  retained_wages numeric(12,2) not null default 0 check (retained_wages >= 0),
  employer_taxes numeric(12,2) not null default 0 check (employer_taxes >= 0),
  fees numeric(12,2) not null default 0 check (fees >= 0),
  paid_tips numeric(12,2) not null default 0 check (paid_tips >= 0 and paid_tips <= replaced_wages + retained_wages),
  marketing_attribution numeric(12,2) not null default 0 check (marketing_attribution >= 0 and marketing_attribution <= retained_wages + employer_taxes),
  source_report text not null check (length(trim(source_report)) > 0),
  source_reference text not null check (length(trim(source_reference)) > 0),
  period_start date,
  period_end date,
  evidence jsonb not null check (jsonb_typeof(evidence) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (qb_entity, qb_transaction_id),
  check (replaced_wages + retained_wages + employer_taxes + fees = expected_total),
  check ((period_start is null and period_end is null) or
    (period_start is not null and period_end is not null and period_start <= period_end))
);

comment on table public.payroll_funding_reconciliations is
  'Provider-verified allocation of existing QuickBooks payments. Replaced wages require employee/work-period coverage evidence; retained wages include untracked workers. Employee withholding is part of gross wages, never additional employer tax. Marketing attribution is a subset, not an extra expense. No payroll is submitted by this table.';

alter table public.payroll_funding_reconciliations enable row level security;
revoke all on public.payroll_funding_reconciliations from anon, authenticated;
grant select, insert, update, delete on public.payroll_funding_reconciliations to service_role;
create policy payroll_funding_reconciliations_service_only
  on public.payroll_funding_reconciliations for all to service_role
  using (true) with check (true);
create index payroll_funding_reconciliations_txn_date_idx
  on public.payroll_funding_reconciliations (txn_date);
