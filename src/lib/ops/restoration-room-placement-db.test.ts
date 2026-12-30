// @vitest-environment node
import { readFileSync } from 'node:fs'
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
  } finally {
    await db.close()
  }
})
