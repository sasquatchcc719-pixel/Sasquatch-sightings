// @vitest-environment node
import { readFileSync } from 'node:fs'
import { drawnRooms } from './restoration-drawn-room'
import {
  applyPlanEdit,
  planWalls,
  type PlanSnapshot,
  type PlanAction,
} from './restoration-plan-edits'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const migration = readFileSync(
  new URL(
    '../../../supabase/migrations/20261230191007_attach_restoration_room.sql',
    import.meta.url,
  ),
  'utf8',
)

const saveMigration = readFileSync(
  new URL(
    '../../../supabase/migrations/20261230193026_save_restoration_room.sql',
    import.meta.url,
  ),
  'utf8',
)

const project = '10000000-0000-4000-8000-000000000000'
const bedroom = '20000000-0000-4000-8000-000000000000'
const bathroom = '30000000-0000-4000-8000-000000000000'

it('atomically places and repositions only the bathroom, preserving other walls and its doorway', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table restoration_projects (id uuid primary key);
      create table restoration_areas (
        id uuid primary key,
        project_id uuid references restoration_projects,
        geometry jsonb,
        affected_sqft numeric,
        name text,
        floor_sqft numeric,
        wall_linear_ft numeric,
        ceiling_height_ft numeric,
        affected_wall_ceiling_sqft numeric,
        insets_offsets integer,
        updated_at timestamptz default now()
      );
      create table restoration_plan_nodes (
        id uuid primary key default gen_random_uuid(),
        project_id uuid references restoration_projects,
        x numeric(8,2) not null,
        y numeric(8,2) not null
      );
      create table restoration_plan_walls (
        id uuid primary key default gen_random_uuid(),
        project_id uuid references restoration_projects,
        area_id uuid references restoration_areas,
        start_node_id uuid references restoration_plan_nodes,
        end_node_id uuid references restoration_plan_nodes,
        is_partial_height boolean default false
      );
      create table restoration_area_openings (
        id uuid primary key default gen_random_uuid(),
        wall_id uuid references restoration_plan_walls on delete cascade,
        offset_ft numeric default 0,
        width_ft numeric default 2
      );
      insert into restoration_projects values ('${project}');
      insert into restoration_areas (id, project_id, geometry, affected_sqft) values
        ('${bedroom}', '${project}', '{"length_ft":15,"width_ft":12}', 180),
        ('${bathroom}', '${project}', null, 12);
      with start_node as (
        insert into restoration_plan_nodes (project_id, x, y) values ('${project}',0,0) returning id
      ), end_node as (
        insert into restoration_plan_nodes (project_id, x, y) values ('${project}',15,0) returning id
      )
      insert into restoration_plan_walls (project_id, area_id, start_node_id, end_node_id)
      select '${project}', '${bedroom}', start_node.id, end_node.id from start_node, end_node;
    `)
    await db.exec(migration)
    const {
      rows: [privileges],
    } = await db.query(
      `select has_function_privilege('anon', signature, 'execute') as anon,
              has_function_privilege('authenticated', signature, 'execute') as authenticated,
              has_function_privilege('service_role', signature, 'execute') as service_role
       from (values ('attach_restoration_room(uuid,uuid,jsonb,jsonb,jsonb,jsonb)')) s(signature)`,
    )
    expect(privileges).toEqual({
      anon: false,
      authenticated: false,
      service_role: true,
    })

    const snapshot = async () => {
      const { rows: nodes } = await db.query<{
        id: string
        x: number
        y: number
      }>(
        'select id, x::float as x, y::float as y from restoration_plan_nodes order by id',
      )
      const { rows: walls } = await db.query(
        'select id, area_id, start_node_id, end_node_id, is_partial_height from restoration_plan_walls order by id',
      )
      return { nodes, walls }
    }
    const save = (
      plan: Awaited<ReturnType<typeof snapshot>>,
      corners: Array<{ id: string | null; x: number; y: number }>,
    ) =>
      db.query('select attach_restoration_room($1, $2, $3, $4, $5, $6)', [
        project,
        bathroom,
        JSON.stringify(plan.nodes),
        JSON.stringify(plan.walls),
        null,
        JSON.stringify(corners),
      ])

    const initial = await snapshot()
    const rectangle = [
      [3, 0],
      [7, 0],
      [7, -3],
      [3, -3],
    ].map(([x, y]) => ({ id: null, x, y }))
    await save(initial, rectangle)
    const afterInsert = await snapshot()
    expect(afterInsert.nodes).toHaveLength(6)
    expect(afterInsert.walls).toHaveLength(5)
    await expect(save(initial, rectangle)).rejects.toMatchObject({
      code: '40001',
    })

    const {
      rows: [door],
    } = await db.query(
      'insert into restoration_area_openings (wall_id) select id from restoration_plan_walls where area_id = $1 limit 1 returning *',
      [bathroom],
    )
    const bedroomIds = new Set(initial.nodes.map((node) => node.id))
    const moved = afterInsert.nodes
      .filter((node) => !bedroomIds.has(node.id))
      .map((node) => ({ ...node, x: node.x + 2 }))
    await expect(save(afterInsert, moved.slice(1))).rejects.toMatchObject({
      code: '40001',
    })
    expect(await snapshot()).toEqual(afterInsert)

    await save(afterInsert, moved)
    const final = await snapshot()
    expect(final.walls).toEqual(afterInsert.walls)
    expect(final.nodes.filter((node) => bedroomIds.has(node.id))).toEqual(
      initial.nodes,
    )
    expect(final.nodes.filter((node) => !bedroomIds.has(node.id))).toEqual(
      moved,
    )
    const {
      rows: [savedDoor],
    } = await db.query('select * from restoration_area_openings')
    expect(savedDoor).toEqual(door)
    const {
      rows: [savedArea],
    } = await db.query(
      'select affected_sqft::int as sqft, geometry from restoration_areas where id = $1',
      [bathroom],
    )
    expect(savedArea).toEqual({ sqft: 12, geometry: null })

    await db.exec(saveMigration)
    const roomId = '40000000-0000-4000-8000-000000000000'
    const newGeometry = { length_ft: 4, width_ft: 3 }
    const createRoom = (plan: Awaited<ReturnType<typeof snapshot>>) =>
      db.query(
        'select save_restoration_room($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [
          project,
          roomId,
          JSON.stringify(plan.nodes),
          JSON.stringify(plan.walls),
          null,
          JSON.stringify(rectangle),
          JSON.stringify({ name: 'Laundry', ceilingFt: 8 }),
          null,
          JSON.stringify(newGeometry),
          null,
        ],
      )
    await expect(createRoom(initial)).rejects.toMatchObject({ code: '40001' })
    expect(
      (
        await db.query('select id from restoration_areas where id = $1', [
          roomId,
        ])
      ).rows,
    ).toEqual([])
    await createRoom(final)
    await createRoom(final)
    const planWithLaundry = await snapshot()
    expect(planWithLaundry.walls).toHaveLength(final.walls.length + 4)
    const {
      rows: [laundry],
    } = await db.query(
      'select name, affected_sqft::int as sqft, wall_linear_ft::int as perimeter, geometry from restoration_areas where id = $1',
      [roomId],
    )
    expect(laundry).toEqual({
      name: 'Laundry',
      sqft: 12,
      perimeter: 14,
      geometry: newGeometry,
    })

    const originalBathroomIds = new Set(moved.map((node) => node.id))
    const contracted = planWithLaundry.nodes
      .filter((node) => originalBathroomIds.has(node.id))
      .map((node) => ({ ...node, x: node.x / 10, y: node.y / 10 }))
    const fields = { name: 'Edited Bathroom', affected_sqft: 11 }
    const editRoom = (corners: typeof contracted | null) =>
      db.query(
        'select save_restoration_room($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [
          project,
          bathroom,
          JSON.stringify(planWithLaundry.nodes),
          JSON.stringify(planWithLaundry.walls),
          null,
          corners && JSON.stringify(corners),
          null,
          JSON.stringify(fields),
          null,
          null,
        ],
      )
    await expect(editRoom(contracted)).rejects.toMatchObject({ code: '22023' })
    expect(await snapshot()).toEqual(planWithLaundry)
    await editRoom(null)
    expect(await snapshot()).toEqual(planWithLaundry)
    const {
      rows: [edited],
    } = await db.query(
      'select name, affected_sqft::int as sqft from restoration_areas where id = $1',
      [bathroom],
    )
    expect(edited).toEqual({ name: 'Edited Bathroom', sqft: 11 })

    await db.exec(`
      alter table restoration_plan_nodes add created_at timestamptz default now();
      alter table restoration_plan_walls add created_at timestamptz default now(),add thickness_in numeric default 4.5,add height_ft numeric,add label text;
      alter table restoration_area_openings add created_at timestamptz default now(),add area_id uuid,add kind text default 'doorway',add wall_index int default 0,add connects_area_id uuid;
      update restoration_areas set wall_linear_ft=8,affected_wall_ceiling_sqft=9,insets_offsets=2 where id='${bathroom}';
    `)
    await db.exec(
      readFileSync(
        new URL(
          '../../../supabase/migrations/20261230195110_restoration_plan_edits.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    )
    const read = async () =>
      (
        await db.query<{ plan: PlanSnapshot }>(
          'select read_restoration_plan($1) as plan',
          [project],
        )
      ).rows[0].plan
    const savePlan = async (plan: PlanSnapshot, action: PlanAction) => {
      const next = applyPlanEdit(plan, action)
      await db.query('select edit_restoration_plan($1,$2,$3)', [
        project,
        plan.version,
        next ? JSON.stringify(next) : null,
      ])
      return read()
    }
    await db.exec(readFileSync(new URL(
      '../../../supabase/migrations/20261231194027_save_drawn_restoration_room.sql', import.meta.url,
    ), 'utf8'))
    const prior = await read()
    const inset = await savePlan(prior, {
      type: 'inset',
      areaId: roomId,
      nodeId: prior.walls.find((w) => w.area_id === roomId)!.start_node_id,
      widthFt: 2,
      depthFt: 1,
    })
    expect(inset.areas.find((a) => a.id === roomId)?.floor_sqft).toBe(10)
    expect(inset.walls).toHaveLength(prior.walls.length + 2)
    expect(
      (
        await db.query(
          'select affected_sqft::int,wall_linear_ft::int from restoration_areas where id=$1',
          [roomId],
        )
      ).rows[0],
    ).toEqual({ affected_sqft: 12, wall_linear_ft: 14 })
    expect(await savePlan(inset, { type: 'undo' })).toEqual(prior)
    const divided = await savePlan(prior, {
      type: 'pivot',
      wallId: prior.walls.find((w) => w.area_id === roomId)!.id,
      offsetFt: 1.5,
    })
    expect(divided.canUndo).toBe(true)
    expect(divided.walls.length).toBe(prior.walls.length + 1)
    await expect(savePlan(prior, { type: 'undo' })).rejects.toMatchObject({
      code: '40001',
    })
    const cleared = await savePlan(divided, { type: 'clear' })
    expect(cleared.walls).toHaveLength(0)
    const recovered = await savePlan(cleared, { type: 'undo' })
    expect(recovered).toEqual(divided)
    const restored = await savePlan(recovered, { type: 'undo' })
    expect(restored).toEqual(prior)
    const detached = await savePlan(restored, {
      type: 'detach',
      areaId: bathroom,
    })
    expect(detached.nodes).not.toEqual(restored.nodes)
    await db.exec(
      `update restoration_areas set affected_sqft=7 where id='${bathroom}'`,
    )
    expect(await savePlan(detached, { type: 'undo' })).toEqual(prior)
    const billing = await db.query(
      'select affected_sqft::int,wall_linear_ft::int,affected_wall_ceiling_sqft::int,insets_offsets from restoration_areas where id=$1',
      [bathroom],
    )
    expect(billing.rows[0]).toEqual({
      affected_sqft: 7,
      wall_linear_ft: 8,
      affected_wall_ceiling_sqft: 9,
      insets_offsets: 2,
    })
    const beforeAttach = await snapshot()
    const newArea = crypto.randomUUID()
    await db.query('select edit_restoration_plan($1,$2,$3,$4)', [
      project,
      prior.version,
      JSON.stringify({
        floor_sqft: 12,
        plan_perimeter_ft: 14,
        plan_closets: [],
      }),
      JSON.stringify({
        target_area: newArea,
        expected_nodes: beforeAttach.nodes,
        expected_walls: beforeAttach.walls,
        new_room: { name: 'Hall', ceilingFt: 8 },
        new_geometry: { length_ft: 4, width_ft: 3 },
        corners: [
          { x: 30, y: 0 },
          { x: 34, y: 0 },
          { x: 34, y: 3 },
          { x: 30, y: 3 },
        ],
      }),
    ])
    const placed = await read()
    expect(placed.walls.length).toBe(prior.walls.length + 4)
    // Exercise the same plan RPC used by the editor, including its undo stack.
    await db.exec(`
      alter table restoration_projects add status text default 'active', add invoice_id uuid,
        add billing_status text default 'not_ready', add estimate_signed_at timestamptz, add final_report_frozen_at timestamptz;
      create table ops_appointments(id uuid primary key, restoration_project_id uuid, kind text, status text);
      create table ops_appointment_line_items(appointment_id uuid, restoration_catalog_code text,
        pricing_unit_snapshot text, quantity numeric, unit_price numeric, line_total numeric, excluded_at timestamptz);
      create table restoration_estimate_lines(project_id uuid, restoration_catalog_code text,
        unit text, quantity numeric, unit_price numeric, line_total numeric, units numeric, days numeric);
      insert into ops_appointments values ('${project}','${project}','restoration','completed');
    `)
    await db.exec(readFileSync(new URL(
      '../../../supabase/migrations/20261230210454_restoration_map_quantities.sql', import.meta.url,
    ), 'utf8'))
    await db.exec(`
      insert into ops_appointment_line_items values ('${project}','PAD','SF',12,2,24,null,'{${newArea}}');
      insert into restoration_estimate_lines values ('${project}','BASE','LF',14,3,42,null,null,'{${newArea}}');
    `)
    const amounts = async () => (await db.query(`
      select i.line_total::float as pad, e.line_total::float as base
        from ops_appointment_line_items i cross join restoration_estimate_lines e
    `)).rows[0]
    const wider = await savePlan(placed, {
      type: 'move',
      moves: placed.nodes.filter(n => n.x === 34).map(n => ({ id: n.id, x: 36, y: n.y })),
    })
    expect(await amounts()).toEqual({ pad: 36, base: 54 })
    expect(await savePlan(wider, { type: 'undo' })).toEqual(placed)
    expect(await amounts()).toEqual({ pad: 24, base: 42 })
    const opening = { side: 1, offsetFt: 0.5, widthFt: 2 }
    const withCloset = await savePlan(placed, {
      type: 'closet',
      areaId: newArea,
      closet: { x: 30, y: 0, width: 1.5, depth: 3, angle: 0, opening },
    })
    expect(
      withCloset.areas.find((a) => a.id === newArea)?.plan_closets[0].opening,
    ).toEqual(opening)
    const closet = withCloset.areas.find(a => a.id === newArea)!.plan_closets[0]
    const sharedOpening = { ...opening, side: 3 }
    const shared = await savePlan(withCloset, {
      type: 'closet',
      areaId: newArea,
      closet: { ...closet, opening: sharedOpening },
    })
    expect(shared.areas.find(a => a.id === newArea)?.plan_closets).toEqual([
      { ...closet, opening: sharedOpening },
    ])
    expect(shared.walls).toEqual(placed.walls)
    expect(await amounts()).toEqual({ pad: 24, base: 42 })
    expect(await savePlan(shared, { type: 'undo' })).toEqual(withCloset)
    expect(await savePlan(withCloset, { type: 'undo' })).toEqual(placed)
    const undone = await savePlan(placed, { type: 'undo' })
    expect(undone.walls).toEqual(prior.walls)
    expect(undone.areas.find((a) => a.id === newArea)?.floor_sqft).toBe(12)

    let traced = undone
    for (const [x1,y1,x2,y2] of [[38,0,48,0],[46,0,46,4],[46,4,40,4],[40,4,40,0]]) {
      traced = await savePlan(traced, { type:'draw', x1,y1,x2,y2 })
    }
    const longWall = traced.walls.find(w => traced.nodes.some(n => n.id === w.start_node_id && n.x === 38))!
    traced = await savePlan(traced, {
      type: 'door', wallId: longWall.id, kind: 'doorway', offsetFt: 3, widthFt: 3,
    })
    const doorway = traced.openings.find(o => o.wall_id === longWall.id)!
    const [candidate] = drawnRooms(traced.nodes, planWalls(traced))
    const finish = { type: 'finishRoom' as const, areaId: newArea, outlineKey: candidate.key }
    const linked = await savePlan(traced, finish)
    expect(linked.walls.filter(w => w.area_id === newArea)).toHaveLength(4)
    const movedDoor = linked.openings.find(o => o.id === doorway.id)!
    expect(movedDoor.offset_ft).toBe(1)
    expect(linked.walls.find(w => w.id === movedDoor.wall_id)?.area_id).toBe(newArea)
    expect(await amounts()).toEqual({ pad: 48, base: 60 })
    expect((await db.query('select affected_sqft::int as wet from restoration_areas where id=$1', [newArea])).rows[0]).toEqual({ wet: 12 })
    expect(await savePlan(linked, {type:'undo'})).toEqual(traced)
    expect(await amounts()).toEqual({ pad: 24, base: 42 })
    const customId = crypto.randomUUID()
    const custom = await savePlan(traced, {...finish,areaId:customId,newRoom:{name:'Shower room',ceilingFt:9}})
    expect(custom.areas.find(a=>a.id===customId)).toMatchObject({floor_sqft:24,plan_perimeter_ft:20})
    expect((await db.query('select name,ceiling_height_ft::int as height,affected_sqft from restoration_areas where id=$1', [customId])).rows[0])
      .toEqual({ name:'Shower room', height:9, affected_sqft:null })
    await expect(savePlan(traced,finish)).rejects.toMatchObject({code:'40001'})
    let latest = await savePlan(custom, {type:'undo'})
    expect(latest.walls).toEqual(traced.walls)
    for (let i = 0; i < 11; i++) {
      latest = await savePlan(latest, {
        type: 'draw',
        x1: 60,
        y1: i * 3,
        x2: 68,
        y2: i * 3,
      })
    }
    for (let i = 0; i < 10; i++) {
      expect(latest.canUndo).toBe(true)
      latest = await savePlan(latest, { type: 'undo' })
    }
    expect(latest.canUndo).toBe(false)
    expect(latest.walls).toHaveLength(traced.walls.length + 1)
    await expect(savePlan(latest, { type: 'undo' })).rejects.toMatchObject({
      code: '40001',
    })
  } finally {
    await db.close()
  }
})
