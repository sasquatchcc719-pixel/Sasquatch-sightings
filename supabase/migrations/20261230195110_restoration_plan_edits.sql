-- Map measurements are independent of the technician's affected quantities.
alter table public.restoration_areas
  add column plan_perimeter_ft numeric,
  add column plan_closets jsonb not null default '[]';

create table public.restoration_plan_undo (
  project_id uuid primary key references public.restoration_projects on delete cascade,
  history jsonb[] not null,
  applied_version text not null
);
alter table public.restoration_plan_undo enable row level security;
revoke all on public.restoration_plan_undo from public, anon, authenticated;
grant select, insert, update, delete on public.restoration_plan_undo to service_role;

-- A stable order makes the revision independent of physical row order.
-- Exclude billing and moisture fields from both revisions and undo.
create function public.read_restoration_plan(target_project uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with snapshot as (
    select jsonb_build_object(
      'nodes', coalesce((select jsonb_agg(n order by n.id) from public.restoration_plan_nodes n
        where n.project_id = target_project), '[]'),
      'walls', coalesce((select jsonb_agg(w order by w.id) from public.restoration_plan_walls w
        where w.project_id = target_project), '[]'),
      'openings', coalesce((select jsonb_agg(o order by o.id) from public.restoration_area_openings o
        join public.restoration_plan_walls w on o.wall_id = w.id where w.project_id = target_project), '[]'),
      'areas', coalesce((select jsonb_agg(a order by a.id) from (
        select id, geometry, floor_sqft, plan_perimeter_ft, plan_closets from public.restoration_areas
        where project_id = target_project
      ) a), '[]')
    ) as plan
  ), revision as (select plan, md5(plan::text) as version from snapshot)
  select plan || jsonb_build_object('version', version, 'canUndo', exists(
    select from public.restoration_plan_undo where project_id = target_project and applied_version = version
  )) from revision;
$$;

-- Only the staff API computes changes. Never accept a client-supplied snapshot.
create function public.edit_restoration_plan(
  target_project uuid, expected_version text, next_plan jsonb, room_save jsonb default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  prior jsonb;
  history_stack jsonb[];
  applied text;
  undoing boolean := next_plan is null and room_save is null;
  target uuid := (room_save->>'target_area')::uuid;
begin
  perform id from public.restoration_projects where id = target_project for update;
  if not found then raise exception 'Project changed' using errcode = '40001'; end if;
  perform id from public.restoration_areas where project_id = target_project order by id for update;
  perform id from public.restoration_plan_walls where project_id = target_project order by id for update;
  perform id from public.restoration_plan_nodes where project_id = target_project order by id for update;
  perform o.id from public.restoration_area_openings o join public.restoration_plan_walls w on o.wall_id = w.id
    where w.project_id = target_project order by o.id for update of o;
  prior := public.read_restoration_plan(target_project);
  if prior->>'version' is distinct from expected_version then
    raise exception 'Plan changed' using errcode = '40001';
  end if;
  -- Only extend a continuous history. A legacy writer or room deletion
  -- invalidates the stack rather than risking a stale restore.
  select history into history_stack from public.restoration_plan_undo
    where project_id = target_project and applied_version = expected_version;
  if undoing then
    if not found then raise exception 'Undo expired' using errcode = '40001'; end if;
    next_plan := history_stack[1];
    history_stack := history_stack[2:10];
  end if;

  if room_save is not null then
    perform public.save_restoration_room(
      target_project, target, room_save->'expected_nodes', room_save->'expected_walls',
      nullif(room_save->'expected_geometry','null'), nullif(room_save->'corners','null'),
      nullif(room_save->'new_room','null'), nullif(room_save->'area_fields','null'),
      nullif(room_save->'new_geometry','null'), (room_save->>'expected_updated_at')::timestamptz
    );
    update public.restoration_areas set
      plan_closets = next_plan->'plan_closets',
      floor_sqft = (next_plan->>'floor_sqft')::numeric,
      plan_perimeter_ft = (next_plan->>'plan_perimeter_ft')::numeric
      where project_id = target_project and id = target;
  else
    -- Upsert in dependency order. In particular move openings off a split
    -- segment before deleting it, so cascade cannot discard the doorway.
    insert into public.restoration_plan_nodes as n (id,project_id,x,y,created_at)
      select id,target_project,x,y,coalesce(created_at, now())
      from jsonb_populate_recordset(null::public.restoration_plan_nodes,next_plan->'nodes')
      on conflict (id) do update set x=excluded.x, y=excluded.y
      where n.project_id=target_project and (n.x,n.y) is distinct from (excluded.x,excluded.y);

    insert into public.restoration_plan_walls as w
      (id,project_id,start_node_id,end_node_id,area_id,thickness_in,height_ft,is_partial_height,label,created_at)
      select id,target_project,start_node_id,end_node_id,area_id,coalesce(thickness_in,4.5),height_ft,
        coalesce(is_partial_height,false),label,coalesce(created_at,now())
      from jsonb_populate_recordset(null::public.restoration_plan_walls,next_plan->'walls')
      on conflict (id) do update set start_node_id=excluded.start_node_id, end_node_id=excluded.end_node_id
      where w.project_id=target_project and (w.start_node_id,w.end_node_id)
        is distinct from (excluded.start_node_id,excluded.end_node_id);

    insert into public.restoration_area_openings as o
      (id,wall_id,area_id,kind,wall_index,offset_ft,width_ft,connects_area_id,created_at)
      select id,wall_id,area_id,kind,coalesce(wall_index,0),offset_ft,width_ft,connects_area_id,coalesce(created_at,now())
      from jsonb_populate_recordset(null::public.restoration_area_openings,next_plan->'openings')
      on conflict (id) do update set wall_id=excluded.wall_id, offset_ft=excluded.offset_ft
      where (o.wall_id,o.offset_ft) is distinct from (excluded.wall_id,excluded.offset_ft)
        and exists(select from public.restoration_plan_walls where id=o.wall_id and project_id=target_project);

    delete from public.restoration_area_openings o using public.restoration_plan_walls w
      where w.id=o.wall_id and w.project_id=target_project
      and not exists(select from jsonb_array_elements(next_plan->'openings') e where e->>'id'=o.id::text);
    delete from public.restoration_plan_walls w where w.project_id=target_project
      and not exists(select from jsonb_array_elements(next_plan->'walls') e where e->>'id'=w.id::text);
    delete from public.restoration_plan_nodes n where n.project_id=target_project
      and not exists(select from jsonb_array_elements(next_plan->'nodes') e where e->>'id'=n.id::text);

    update public.restoration_areas a set floor_sqft=b.floor_sqft, plan_perimeter_ft=b.plan_perimeter_ft,
      plan_closets=b.plan_closets, geometry=coalesce(b.geometry,a.geometry), updated_at=now()
    from jsonb_populate_recordset(null::public.restoration_areas,next_plan->'areas') b
    where a.project_id=target_project and a.id=b.id and
      (a.floor_sqft,a.plan_perimeter_ft,a.plan_closets,a.geometry)
      is distinct from (b.floor_sqft,b.plan_perimeter_ft,b.plan_closets,coalesce(b.geometry,a.geometry));
  end if;

  applied := public.read_restoration_plan(target_project)->>'version';
  if undoing or applied <> expected_version then
    if not undoing then
      history_stack := array_prepend(prior, history_stack[1:9]);
    end if;
    if cardinality(history_stack) = 0 then
      delete from public.restoration_plan_undo where project_id = target_project;
    else
      insert into public.restoration_plan_undo values (target_project,history_stack,applied)
        on conflict (project_id) do update set history=excluded.history, applied_version=excluded.applied_version;
    end if;
  end if;
end;
$$;
revoke all on function public.read_restoration_plan(uuid), public.edit_restoration_plan(uuid,text,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.read_restoration_plan(uuid), public.edit_restoration_plan(uuid,text,jsonb,jsonb)
  to service_role;
