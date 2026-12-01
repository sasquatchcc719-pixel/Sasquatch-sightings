alter table public.jobs
  add column public_content_updated_at timestamptz;

comment on column public.jobs.public_content_updated_at is
  'Last verified change to published job report content; never substitutes for published_at.';

create function public.set_job_public_content_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if new.status = 'published' and
    row(new.status, new.ai_description, new.image_url, new.image_filename,
        new.city, new.neighborhood, new.gps_fuzzy_lat, new.gps_fuzzy_lng,
        new.service_id, new.slug, new.published_at, new.ops_invoice_id)
    is distinct from
    row(old.status, old.ai_description, old.image_url, old.image_filename,
        old.city, old.neighborhood, old.gps_fuzzy_lat, old.gps_fuzzy_lng,
        old.service_id, old.slug, old.published_at, old.ops_invoice_id)
  then
    new.public_content_updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

-- Exercise the trigger in an isolated fixture before installing it on jobs.
do $fixture$
declare
  recorded timestamptz;
begin
  create temporary table job_public_clock_fixture (
    status text, ai_description text, image_url text, image_filename text,
    city text, neighborhood text, gps_fuzzy_lat numeric, gps_fuzzy_lng numeric,
    service_id uuid, slug text, published_at timestamptz, ops_invoice_id uuid,
    raw_voice_input text, public_content_updated_at timestamptz
  ) on commit drop;
  create trigger fixture_public_clock before update on job_public_clock_fixture
    for each row execute function public.set_job_public_content_updated_at();
  insert into job_public_clock_fixture(status, ai_description, raw_voice_input)
    values ('draft', 'draft report', 'original notes');
  update job_public_clock_fixture set ai_description = 'draft edit';
  if (select public_content_updated_at from job_public_clock_fixture) is not null then
    raise exception 'Draft edits must not set the public content clock';
  end if;
  update job_public_clock_fixture
    set status = 'published', published_at = '2026-01-01T00:00:00Z';
  select public_content_updated_at into recorded from job_public_clock_fixture;
  if recorded is null then raise exception 'Publishing must set the public content clock'; end if;
  update job_public_clock_fixture set raw_voice_input = 'private notes edited';
  update job_public_clock_fixture set ai_description = ai_description;
  if (select public_content_updated_at from job_public_clock_fixture) is distinct from recorded then
    raise exception 'Private or no-op edits must not change the public content clock';
  end if;
  update job_public_clock_fixture set public_content_updated_at = '2026-01-01T00:00:00Z';
  update job_public_clock_fixture set ai_description = 'verified public edit';
  if (select public_content_updated_at from job_public_clock_fixture) <= '2026-01-01T00:00:00Z'::timestamptz then
    raise exception 'Published description edits must advance the public content clock';
  end if;
  update job_public_clock_fixture set public_content_updated_at = '2026-01-01T00:00:00Z';
  update job_public_clock_fixture set image_url = 'fixture-photo';
  if (select public_content_updated_at from job_public_clock_fixture) <= '2026-01-01T00:00:00Z'::timestamptz then
    raise exception 'Published photo changes must advance the public content clock';
  end if;
  if (select published_at from job_public_clock_fixture) is distinct from '2026-01-01T00:00:00Z'::timestamptz then
    raise exception 'Public content edits must preserve publication history';
  end if;
end;
$fixture$;

create trigger jobs_public_content_clock
before update on public.jobs
for each row execute function public.set_job_public_content_updated_at();
