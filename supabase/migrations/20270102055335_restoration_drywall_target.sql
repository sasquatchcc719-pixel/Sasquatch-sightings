begin;

alter table public.restoration_reading_points
  add column dry_standard_source text
  check (dry_standard_source in ('drywall_default', 'drywall_measured', 'field_measurement'));

create function public.set_restoration_drywall_target()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.material = 'Drywall' and new.dry_standard is null then
    new.dry_standard := 10;
    new.dry_standard_source := 'drywall_default';
  elsif new.material = 'Drywall' and new.dry_standard_source = 'field_measurement' then
    new.dry_standard_source := 'drywall_measured';
  elsif new.material is distinct from 'Drywall'
     and new.dry_standard_source in ('drywall_default', 'drywall_measured') then
    new.dry_standard := null;
    new.dry_standard_source := null;
  end if;
  return new;
end;
$$;

create trigger set_restoration_drywall_target
  before insert or update of material, dry_standard, dry_standard_source on public.restoration_reading_points
  for each row execute function public.set_restoration_drywall_target();

commit;
