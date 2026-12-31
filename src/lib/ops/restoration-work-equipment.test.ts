// @vitest-environment node
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('saves a mixed visit once, with unassigned units and no flat fan charge, or rolls it all back', async () => {
  const db = new PGlite()
  const project = '00000000-0000-4000-8000-000000000001'
  const visit = '00000000-0000-4000-8000-000000000002'
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table restoration_projects(id uuid, status text, invoice_id uuid, billing_status text, final_report_frozen_at timestamptz);
      create table ops_appointments(id uuid, appointment_date date, restoration_project_id uuid, kind text, status text);
      create table ops_invoices(appointment_id uuid);
      create table restoration_catalog_items(code text, is_enabled boolean);
      create table restoration_equipment_placements(project_id uuid, catalog_code text, placed_on date, placed_at timestamptz, area_id uuid, map_x numeric, map_y numeric);
      create table ops_appointment_line_items(id uuid default gen_random_uuid(), appointment_id uuid, name_snapshot text not null,
        restoration_catalog_code text, quantity numeric, unit_price numeric, line_total numeric, pricing_unit_snapshot text,
        map_room_ids uuid[], duration_minutes integer, buffer_minutes integer);
      insert into restoration_projects values ('${project}','active',null,'not_ready',null);
      insert into ops_appointments values ('${visit}','2026-12-30','${project}','restoration','completed');
      insert into restoration_catalog_items values ('DRY',true),('DHM>>',true);
    `)
    await db.exec(
      readFileSync(
        new URL(
          '../../../supabase/migrations/20261231222301_add_restoration_work_equipment.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    )
    const add = (work: object[]) =>
      db.query(
        'select public.add_restoration_work_equipment($1,$2,$3,$4) as result',
        [
          visit,
          project,
          JSON.stringify([
            { code: 'DRY', units: 7 },
            { code: 'DHM>>', units: 1 },
          ]),
          JSON.stringify(work),
        ],
      )
    await expect(add([{}])).rejects.toThrow(/not-null/)
    const mixed = await add([
      {
        name_snapshot: 'base',
        restoration_catalog_code: 'BASE',
        quantity: 12,
        unit_price: 1.57,
        line_total: 18.84,
        pricing_unit_snapshot: 'LF',
      },
    ])
    expect(mixed.rows[0]).toMatchObject({
      result: { placed: 8, lines: [{ restoration_catalog_code: 'BASE' }] },
    })
    expect(
      (
        await db.query(`
      select catalog_code, count(*)::int as units from restoration_equipment_placements
      where project_id='${project}' and placed_on='2026-12-30' and area_id is null and map_x is null and map_y is null
      group by 1 order by 1`)
      ).rows,
    ).toEqual([
      { catalog_code: 'DHM>>', units: 1 },
      { catalog_code: 'DRY', units: 7 },
    ])
    await db.exec("update restoration_projects set status='closed'")
    await expect(add([])).rejects.toThrow(/billing status/)
  } finally {
    await db.close()
  }
}, 20000)
