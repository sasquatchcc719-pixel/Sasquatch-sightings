create or replace function public.attach_restoration_room(
  target_project uuid,
  target_area uuid,
  expected_nodes jsonb,
  expected_walls jsonb,
  expected_geometry jsonb,
  corners jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actual_geometry jsonb;
  node_ids uuid[];
  corner jsonb;
  moved_count integer;
begin
  -- Serialize placements against the same plan, and hold existing walls and
  -- corners stable until the verified placement is written.
  perform id from public.restoration_projects where id = target_project for update;
  select geometry into actual_geometry
  from public.restoration_areas
  where id = target_area and project_id = target_project
  for update;

  if not found or actual_geometry is distinct from expected_geometry then
    raise exception 'Affected area changed' using errcode = '40001';
  end if;

  perform id from public.restoration_plan_walls where project_id = target_project order by id for update;
  perform id from public.restoration_plan_nodes where project_id = target_project order by id for update;

  if coalesce((
    select jsonb_agg(to_jsonb(wall) order by wall.id)
    from (
      select id, area_id, start_node_id, end_node_id, is_partial_height
      from public.restoration_plan_walls where project_id = target_project
    ) wall
  ), '[]'::jsonb) is distinct from (
    select coalesce(jsonb_agg(value order by value->>'id'), '[]'::jsonb)
    from jsonb_array_elements(expected_walls)
  ) or coalesce((
    select jsonb_agg(to_jsonb(node) order by node.id)
    from (
      select id, x, y from public.restoration_plan_nodes where project_id = target_project
    ) node
  ), '[]'::jsonb) is distinct from (
    select coalesce(jsonb_agg(value order by value->>'id'), '[]'::jsonb)
    from jsonb_array_elements(expected_nodes)
  ) then
    raise exception 'Floor plan changed' using errcode = '40001';
  end if;

  if exists (select from public.restoration_plan_walls where project_id = target_project and area_id = target_area) then
    -- Move the existing nodes so the room keeps its wall IDs and door openings.
    update public.restoration_plan_nodes node
    set x = position.x, y = position.y
    from jsonb_to_recordset(corners) as position(id uuid, x numeric, y numeric)
    where node.id = position.id and node.project_id = target_project
      and exists (
        select from public.restoration_plan_walls wall
        where wall.project_id = target_project and wall.area_id = target_area
          and node.id in (wall.start_node_id, wall.end_node_id)
      )
      and not exists (
        select from public.restoration_plan_walls wall
        where wall.project_id = target_project and wall.area_id is distinct from target_area
          and node.id in (wall.start_node_id, wall.end_node_id)
      );
    get diagnostics moved_count = row_count;
    if moved_count <> 4 then
      raise exception 'Room outline changed' using errcode = '40001';
    end if;
  else
    for corner in select value from jsonb_array_elements(corners) loop
      insert into public.restoration_plan_nodes (project_id, x, y)
      values (target_project, (corner->>'x')::numeric, (corner->>'y')::numeric)
      returning array_append(node_ids, id) into node_ids;
    end loop;
    insert into public.restoration_plan_walls (project_id, area_id, start_node_id, end_node_id)
    select target_project, target_area, node_ids[i], node_ids[i % 4 + 1]
    from generate_series(1, 4) as i;
  end if;
end;
$$;

revoke all on function public.attach_restoration_room(uuid, uuid, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.attach_restoration_room(uuid, uuid, jsonb, jsonb, jsonb, jsonb)
  to service_role;
