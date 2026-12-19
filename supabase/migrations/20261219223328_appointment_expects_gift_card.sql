begin;

set local lock_timeout = '5s';

alter table public.ops_appointments
  add column if not exists expects_gift_card boolean not null default false;

comment on column public.ops_appointments.expects_gift_card is
  'The customer plans to present a gift card at checkout. This records booking intent only.';

-- Carry the flag into the atomic insert used by Harry, MCP, and gap bookings.
-- Keep the installed booking checks, function privileges, and transaction intact.
do $migration$
declare
  definition text := pg_get_functiondef('public.mcp_create_appointment(jsonb, uuid)'::regprocedure);
  schedule_function regprocedure;
  current_columns text := $columns$lead_source_detail, original_lead_source
  ) values ($columns$;
  new_columns text := $columns$lead_source_detail, original_lead_source, expects_gift_card
  ) values ($columns$;
  current_values text := $values$p_plan -> 'lead_source' ->> 'original_lead_source'
  ) returning id into appointment_id_value;$values$;
  new_values text := $values$p_plan -> 'lead_source' ->> 'original_lead_source',
    coalesce(p_plan -> 'expects_gift_card' = 'true'::jsonb, false)
  ) returning id into appointment_id_value;$values$;
begin
  if strpos(definition, new_columns) = 0 or strpos(definition, new_values) = 0 then
    if strpos(definition, current_columns) = 0 or strpos(definition, current_values) = 0 then
      raise exception 'Review the installed MCP appointment insert before adding gift card intent';
    end if;

    execute replace(replace(definition, current_columns, new_columns), current_values, new_values);
  end if;

  -- Dispatcher overrides can save the checkbox and the reschedule together.
  foreach schedule_function in array array[
    'public.admin_override_appointment_schedule(uuid, jsonb)'::regprocedure,
    'public.admin_reschedule_blacklisted_appointment(uuid, jsonb)'::regprocedure
  ] loop
    definition := pg_get_functiondef(schedule_function);
    if strpos(definition, 'expects_gift_card = next_row.expects_gift_card,') > 0 then
      continue;
    end if;

    if strpos(definition, 'internal_notes = next_row.internal_notes,') = 0 then
      raise exception 'Review the installed schedule update in %', schedule_function;
    end if;

    execute replace(definition, 'internal_notes = next_row.internal_notes,',
      E'internal_notes = next_row.internal_notes,\n    expects_gift_card = next_row.expects_gift_card,');
  end loop;
end
$migration$;

notify pgrst, 'reload schema';

commit;
