alter table public.ops_appointments add column pending_reschedule jsonb;

comment on column public.ops_appointments.pending_reschedule is
  'Unresolved customer request. A declined or expired offer still requires dispatch confirmation.';

create function public.mcp_manage_pending_reschedule(
  p_actor_id uuid,
  p_request_id uuid,
  p_payload_hash text,
  p_command jsonb,
  p_calendar_version text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  action_name constant text := 'appointment.pending_reschedule';
  appointment_id uuid := (p_command->>'appointment_id')::uuid;
  operation text := p_command->>'action';
  prior public.mcp_action_previews%rowtype;
  appointment public.ops_appointments%rowtype;
  pending jsonb;
  offer jsonb;
  original jsonb;
  slot_date date;
  slot_start time;
  slot_end time;
  slot_staff uuid;
  slot_at timestamptz;
  expires_at timestamptz;
  slot_available boolean := p_calendar_version is not null;
  outcome text := 'recorded';
  receipt jsonb;
begin
  perform set_config('lock_timeout', '5s', true);
  perform pg_advisory_xact_lock(hashtextextended(action_name || ':' || p_actor_id || ':' || p_request_id, 0));

  select * into prior from public.mcp_action_previews
  where actor_user_id = p_actor_id and action_type = action_name
    and idempotency_key = p_request_id::text;
  if found then
    if prior.payload_hash is distinct from p_payload_hash then
      raise exception 'Request ID belongs to a different pending reschedule action';
    end if;
    return prior.result;
  end if;

  -- Acquire the calendar locks before locking the appointment row, in the
  -- same order as other booking writers. The version brackets the live check.
  if operation = 'confirm_offer' and slot_available then
    begin
      perform public.lock_phone_booking_calendar(
        (p_command->'offer'->>'appointment_date')::date,
        (p_command->'offer'->>'staff_user_id')::uuid,
        '{}'::jsonb, p_calendar_version
      );
    exception when serialization_failure then
      slot_available := false;
    end;
  end if;

  select * into appointment from public.ops_appointments
  where id = appointment_id and kind is distinct from 'estimate'
  for update;
  if not found then raise exception 'Service appointment not found'; end if;
  pending := appointment.pending_reschedule;

  if (pending->>'version')::uuid is distinct from (p_command->>'expected_version')::uuid then
    raise exception 'Pending reschedule changed; read the appointment before acting';
  end if;
  if operation <> 'resolve' and (appointment.status not in ('booked', 'confirmed', 'pending_approval')
      or appointment.parked_at is not null or appointment.is_subcontracted is true) then
    raise exception 'The appointment is not eligible for this reschedule workflow';
  end if;
  if operation in ('decline_offer', 'confirm_offer')
      and (pending->'offer'->>'status') is distinct from 'offered' then
    raise exception 'There is no outstanding offer for this appointment';
  end if;

  original := jsonb_build_array(appointment.appointment_date, appointment.start_time,
    appointment.end_time, appointment.assigned_staff_user_id);

  if operation = 'record_request' then
    pending := jsonb_build_object('version', gen_random_uuid(), 'offer', null);
  elsif operation = 'record_offer' then
    offer := p_command->'offer';
    slot_date := (offer->>'appointment_date')::date;
    slot_start := (offer->>'start_time')::time;
    slot_end := (offer->>'end_time')::time;
    slot_at := (slot_date + slot_start) at time zone 'America/Denver';
    expires_at := (offer->>'expires_at')::timestamptz;
    if expires_at <= clock_timestamp() or expires_at > slot_at
        or slot_end <= slot_start or slot_end - slot_start <> appointment.end_time - appointment.start_time
        or (slot_date = appointment.appointment_date and slot_start = appointment.start_time) then
      raise exception 'Offer a future, different slot for the full original duration';
    end if;
    pending := jsonb_build_object('version', gen_random_uuid(),
      'offer', offer || jsonb_build_object('status', 'offered'), 'original', original);
  elsif operation = 'decline_offer' then
    pending := pending || jsonb_build_object('version', gen_random_uuid(),
      'offer', (pending->'offer') || jsonb_build_object('status', 'declined'));
  elsif operation = 'resolve' then
    if pending is null then raise exception 'There is no pending reschedule to resolve'; end if;
    pending := null;
    outcome := 'resolved';
  elsif operation = 'confirm_offer' then
    offer := pending->'offer';
    if p_command->'customer_accepted' is distinct from 'true'::jsonb
        or (p_command->'offer') is distinct from (offer - 'status') then
      raise exception 'Confirmation requires customer acceptance of the exact saved offer';
    end if;
    if original is distinct from pending->'original' then
      raise exception 'The original calendar slot changed after the offer; review the appointment';
    end if;
    slot_date := (offer->>'appointment_date')::date;
    slot_start := (offer->>'start_time')::time;
    slot_end := (offer->>'end_time')::time;
    slot_staff := (offer->>'staff_user_id')::uuid;
    if (offer->>'expires_at')::timestamptz <= clock_timestamp() then
      raise exception 'The offer expired; the dispatch warning remains';
    end if;
    if slot_available and exists (
      select 1 from public.staff_users
      where id = slot_staff and is_active and show_on_calendar
    ) then
      update public.ops_appointments
      set appointment_date = slot_date, start_time = slot_start, end_time = slot_end,
          assigned_staff_user_id = slot_staff, pending_reschedule = null, updated_at = now()
      where id = appointment_id returning * into appointment;
      pending := null;
      outcome := 'rescheduled';
    else
      -- The original remains scheduled. Persist the outcome so replay of
      -- this acceptance cannot move the job if the slot opens later.
      outcome := 'slot_unavailable';
    end if;
  else
    raise exception 'Unknown pending reschedule action';
  end if;

  if operation <> 'confirm_offer' then
    update public.ops_appointments
    set pending_reschedule = pending, updated_at = now()
    where id = appointment_id;
  end if;

  receipt := jsonb_build_object(
    'outcome', outcome,
    'appointment_id', appointment_id,
    'appointment_date', appointment.appointment_date,
    'start_time', appointment.start_time,
    'end_time', appointment.end_time,
    'status', appointment.status,
    'pending_reschedule', pending - 'original',
    'customer_notification_sent', false
  );

  insert into public.mcp_action_previews (
    actor_user_id, action_type, action_payload, payload_hash, preview,
    required_scope, idempotency_key, status, expires_at, executed_at, result
  ) values (
    p_actor_id, action_name, '{}'::jsonb, p_payload_hash, '{}'::jsonb,
    'business:write', p_request_id::text, 'executed', now(), now(), receipt
  );
  insert into public.mcp_action_audit (
    actor_user_id, action_type, status, target_ids, payload_hash, result
  ) values (
    p_actor_id, action_name, outcome, jsonb_build_object('appointment_id', appointment_id),
    p_payload_hash, receipt || jsonb_build_object(
      'request_id', p_request_id, 'action', operation, 'evidence', p_command->'evidence',
      'resolution', p_command->'resolution'
    )
  );
  return receipt;
end;
$$;

revoke all on function public.mcp_manage_pending_reschedule(uuid, uuid, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.mcp_manage_pending_reschedule(uuid, uuid, text, jsonb, text)
  to service_role;
