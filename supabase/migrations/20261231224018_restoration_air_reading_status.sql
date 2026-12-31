-- Existing readings keep their original behavior until a technician marks one.
alter table public.restoration_air_readings
  add column reading_status text not null default 'measured',
  add constraint restoration_air_status_values check (
    (reading_status = 'unavailable' and temp_f is null and rh_pct is null)
    or (reading_status in ('measured','test') and temp_f is not null and rh_pct is not null)
  );
