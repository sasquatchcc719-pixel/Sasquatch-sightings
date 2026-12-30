create or replace function public.save_restoration_room(
  target_project uuid,
  target_area uuid,
  expected_nodes jsonb,
  expected_walls jsonb,
  expected_geometry jsonb,
  corners jsonb,
  new_room jsonb,
  area_fields jsonb,
  new_geometry jsonb,
  expected_updated_at timestamptz
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_area public.restoration_areas%rowtype;
  length_ft numeric;
  width_ft numeric;
begin
  perform id from public.restoration_projects where id = target_project for update;
  if not found then
    raise exception 'Project changed' using errcode = '40001';
  end if;

  select * into current_area from public.restoration_areas
  where id = target_area and project_id = target_project for update;

  if new_room is not null then
    -- A retried save uses the same client-generated ID.
    if found then
      return;
    end if;
    length_ft := (new_geometry->>'length_ft')::numeric;
    width_ft := (new_geometry->>'width_ft')::numeric;
    insert into public.restoration_areas (
      id, project_id, name, geometry, floor_sqft, affected_sqft, wall_linear_ft, ceiling_height_ft
    ) values (
      target_area, target_project, new_room->>'name', new_geometry,
      round(length_ft * width_ft, 2), round(length_ft * width_ft, 2),
      round(2 * (length_ft + width_ft), 2), (new_room->>'ceilingFt')::numeric
    );
  elsif current_area.id is null or current_area.geometry is distinct from expected_geometry
    or (expected_updated_at is not null and current_area.updated_at is distinct from expected_updated_at) then
    raise exception 'Affected area changed' using errcode = '40001';
  end if;

  if corners is not null then
    perform public.attach_restoration_room(
      target_project, target_area, expected_nodes, expected_walls,
      case when new_room is not null then new_geometry else expected_geometry end, corners
    );

    -- Preserve existing door/window locations when resizing an outline.
    if area_fields is not null then
      perform opening.id
      from public.restoration_area_openings opening
      join public.restoration_plan_walls wall on wall.id = opening.wall_id
      where wall.project_id = target_project and wall.area_id = target_area
      for update of opening;

      if exists (
        select from public.restoration_area_openings opening
        join public.restoration_plan_walls wall on wall.id = opening.wall_id
        join public.restoration_plan_nodes a on a.id = wall.start_node_id
        join public.restoration_plan_nodes b on b.id = wall.end_node_id
        where wall.project_id = target_project and wall.area_id = target_area
          and opening.offset_ft + opening.width_ft > round(sqrt((b.x - a.x)^2 + (b.y - a.y)^2), 2) + 0.01
      ) then
        raise exception 'An existing door or window would no longer fit.' using errcode = '22023';
      end if;
    end if;
  end if;

  if area_fields is not null then
    update public.restoration_areas set
      name = area_fields->>'name',
      ceiling_height_ft = (area_fields->>'ceiling_height_ft')::numeric,
      affected_sqft = (area_fields->>'affected_sqft')::numeric,
      wall_linear_ft = (area_fields->>'wall_linear_ft')::numeric,
      affected_wall_ceiling_sqft = (area_fields->>'affected_wall_ceiling_sqft')::numeric,
      insets_offsets = (area_fields->>'insets_offsets')::integer,
      geometry = coalesce(new_geometry, geometry),
      floor_sqft = case when new_geometry is not null then
        round((new_geometry->>'length_ft')::numeric * (new_geometry->>'width_ft')::numeric, 2)
        else floor_sqft end,
      updated_at = now()
    where id = target_area and project_id = target_project;
  elsif new_room is null and new_geometry is not null then
    update public.restoration_areas set geometry = new_geometry, updated_at = now()
    where id = target_area and project_id = target_project;
  end if;
end;
$$;

revoke all on function public.save_restoration_room(uuid, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.save_restoration_room(uuid, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz)
  to service_role;
