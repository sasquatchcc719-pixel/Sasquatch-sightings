create or replace function public.correct_appointment_job_times(
  p_appointment_id uuid,
  p_expected_updated_at timestamptz,
  p_on_my_way_at timestamptz,
  p_completed_at timestamptz,
  p_payment_status text,
  p_changed_by uuid
) returns public.ops_appointments
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous public.ops_appointments;
  corrected public.ops_appointments;
  invoice_id uuid;
  duration interval;
  worked_hours numeric;
begin
  select * into previous from public.ops_appointments
    where id = p_appointment_id for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Job not found.';
  end if;
  if previous.updated_at is distinct from p_expected_updated_at then
    raise exception using errcode = '40001',
      message = 'This job changed while you were editing. Reload it and check the times before saving again.';
  end if;
  if previous.kind <> 'service' or previous.restoration_project_id is not null
      or previous.visit_type is not null or previous.parked_at is not null
      or previous.status not in ('booked', 'confirmed', 'on_my_way', 'in_progress', 'completed') then
    raise exception using errcode = '22023', message = 'Job times cannot be edited for this appointment.';
  end if;
  if p_completed_at is null or not isfinite(p_completed_at) or p_completed_at > now() then
    raise exception using errcode = '22023', message = 'Enter a completion time in the past.';
  end if;
  duration := p_completed_at - p_on_my_way_at;
  if duration <= interval '0 seconds' then
    raise exception using errcode = '22023', message = 'Completion must be after the On My Way time.';
  end if;
  if duration > interval '18 hours' then
    raise exception using errcode = '22023', message = 'The recorded span exceeds 18 hours. Check both dates and times.';
  end if;

  update public.ops_appointments
    set on_my_way_at = p_on_my_way_at,
        completed_at = p_completed_at,
        status = 'completed',
        payment_status = case when previous.status = 'completed'
          then previous.payment_status else p_payment_status end,
        updated_at = clock_timestamp()
    where id = p_appointment_id
    returning * into corrected;

  -- Match utilizationHoursFromAppointment, including the scheduled-slot
  -- fallback when On My Way was never recorded.
  worked_hours := coalesce(
    round(extract(epoch from duration) / 3600, 2),
    round(greatest(0, extract(epoch from (
      date_trunc('minute', previous.appointment_date + previous.end_time)
      - date_trunc('minute', previous.appointment_date + previous.start_time)
    ))) / 3600, 2)
  );

  select id into invoice_id from public.ops_invoices where appointment_id = p_appointment_id;
  update public.revenue_entries
    set hours_worked = worked_hours,
        drive_minutes = case when duration is null then drive_minutes else null end
    where ops_appointment_id = p_appointment_id or ops_invoice_id = invoice_id;
  update public.jobs set hours_worked = worked_hours where ops_invoice_id = invoice_id;

  insert into public.ops_appointment_status_events (appointment_id, from_status, to_status, changed_by, notes)
    values (p_appointment_id, previous.status, corrected.status, p_changed_by,
      format('Manual job time correction. On My Way: %s → %s. Completed: %s → %s.',
        coalesce(previous.on_my_way_at::text, 'none'), coalesce(corrected.on_my_way_at::text, 'none'),
        coalesce(previous.completed_at::text, 'none'), corrected.completed_at::text));

  return corrected;
end;
$$;

revoke all on function public.correct_appointment_job_times(uuid, timestamptz, timestamptz, timestamptz, text, uuid)
  from public, anon, authenticated;
grant execute on function public.correct_appointment_job_times(uuid, timestamptz, timestamptz, timestamptz, text, uuid)
  to service_role;
