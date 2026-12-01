alter table public.maintenance_tasks
  add column completed_meter numeric,
  add column completed_by uuid references auth.users (id) on delete set null;

create function public.record_truckmount_oil_change(
  p_rule_id uuid, p_reading numeric, p_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rule public.maintenance_rules%rowtype;
  v_asset public.fleet_assets%rowtype;
  v_task_id uuid;
  v_now timestamptz;
begin
  if p_reading is null or p_reading < 0 or p_reading >= 'Infinity'::numeric then
    raise exception 'Enter a valid hour-meter reading.' using errcode = '22023';
  end if;

  select * into v_rule
    from public.maintenance_rules
    where id = p_rule_id and active and interval_unit = 'hours'
      and interval_value > 0 and task_name ilike 'Engine oil & filter: change%'
    for update;
  if not found then
    raise exception 'Oil change schedule not found.' using errcode = 'P0002';
  end if;

  select * into v_asset
    from public.fleet_assets
    where id = v_rule.asset_id and active and meter_type = 'hours'
      and asset_type = 'truckmount'
    for update;
  if not found then
    raise exception 'Active truckmount hour meter not found.' using errcode = 'P0002';
  end if;

  if p_reading < v_rule.last_done_meter then
    raise exception 'The reading is below the last oil change at % hours.',
      v_rule.last_done_meter using errcode = '22023';
  end if;

  -- A retry at the same meter returns the existing service without changing its date.
  if p_reading is distinct from v_rule.last_done_meter or not exists (
    select 1 from public.maintenance_tasks
    where rule_id = p_rule_id and status = 'completed' and completed_meter = p_reading
  ) then
    v_now := now();
    select id into v_task_id
      from public.maintenance_tasks
      where rule_id = p_rule_id and status in ('scheduled', 'unassigned')
      order by (status = 'scheduled') desc, triggered_at, id
      limit 1 for update;

    if v_task_id is null then
      insert into public.maintenance_tasks (
        asset_id, rule_id, title, status, completed_at, completed_meter, completed_by
      ) values (
        v_asset.id, p_rule_id, v_asset.name || ': ' || v_rule.task_name, 'completed',
        v_now, p_reading, p_user_id
      );
    else
      update public.maintenance_tasks
        set status = 'completed', completed_at = v_now,
            completed_meter = p_reading, completed_by = p_user_id
        where id = v_task_id;
    end if;

    update public.maintenance_rules
      set last_done_meter = p_reading, last_done_at = v_now
      where id = p_rule_id;

    if v_asset.current_meter is null or p_reading > v_asset.current_meter then
      update public.fleet_assets set current_meter = p_reading where id = v_asset.id;
      insert into public.asset_meter_logs (asset_id, user_id, reading)
        values (v_asset.id, p_user_id, p_reading);
      v_asset.current_meter := p_reading;
    end if;
  end if;

  return jsonb_build_object(
    'lastMeter', p_reading, 'currentMeter', v_asset.current_meter,
    'nextMeter', p_reading + v_rule.interval_value
  );
end;
$$;

revoke execute on function public.record_truckmount_oil_change(uuid, numeric, uuid)
  from public, anon, authenticated;
grant execute on function public.record_truckmount_oil_change(uuid, numeric, uuid)
  to service_role;

-- The daily job may have read the old baseline before the oil change saved.
-- Serialize reminder creation with service recording, then check the baseline again.
create function public.check_truckmount_oil_task()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rule public.maintenance_rules%rowtype;
begin
  if tg_op = 'UPDATE' and old.completed_meter is not null and new.status <> 'completed' then
    raise exception 'An oil change already logged at the meter cannot be reopened.'
      using errcode = '22023';
  end if;

  if new.status not in ('unassigned', 'scheduled') and
     (new.status <> 'completed' or new.completed_meter is not null) then
    return new;
  end if;

  select r.* into v_rule
    from public.maintenance_rules r
    join public.fleet_assets a on a.id = r.asset_id
    where r.id = new.rule_id and r.active and r.interval_unit = 'hours'
      and r.interval_value > 0 and r.task_name ilike 'Engine oil & filter: change%'
      and a.active and a.asset_type = 'truckmount' and a.meter_type = 'hours';
  if not found then
    return new;
  end if;

  if new.status = 'completed' then
    raise exception 'Use Gears to enter the hour-meter reading for this oil change.'
      using errcode = '22023';
  end if;

  if tg_op = 'INSERT' then
    select * into v_rule from public.maintenance_rules where id = new.rule_id for update;
    if not found or not v_rule.active or new.meter_at_trigger is null or
       v_rule.last_done_meter is null or
       new.meter_at_trigger - v_rule.last_done_meter < v_rule.interval_value or exists (
         select 1 from public.maintenance_tasks
         where rule_id = new.rule_id and status in ('unassigned', 'scheduled')
       ) then
      return null;
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function public.check_truckmount_oil_task()
  from public, anon, authenticated;
grant execute on function public.check_truckmount_oil_task() to service_role;

create trigger check_truckmount_oil_task
before insert or update of status on public.maintenance_tasks
for each row execute function public.check_truckmount_oil_task();
