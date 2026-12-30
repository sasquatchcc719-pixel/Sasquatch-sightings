// @vitest-environment node
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'

const db = new PGlite()
const p = '10000000-0000-4000-8000-000000000001'
const bed = '20000000-0000-4000-8000-000000000001'
const bath = '20000000-0000-4000-8000-000000000002'
const both = `{${bed},${bath}}`
const totals = async () =>
  (
    await db.query<{ quantity: number; line_total: number }>(`
  select restoration_catalog_code, quantity::float, line_total::float
  from ops_appointment_line_items order by 1`)
  ).rows
const estimate = async () =>
  (
    await db.query(`
  select quantity::float, line_total::float from restoration_estimate_lines`)
  ).rows

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create table restoration_projects(id uuid primary key, status text default 'active', invoice_id uuid,
      estimate_signed_at timestamptz, billing_status text default 'not_ready', final_report_frozen_at timestamptz);
    create table restoration_areas(id uuid primary key, project_id uuid, floor_sqft numeric,
      plan_perimeter_ft numeric, geometry jsonb, affected_sqft numeric);
    create table ops_appointments(id uuid primary key, restoration_project_id uuid, kind text default 'restoration', status text default 'completed');
    create table ops_appointment_line_items(appointment_id uuid, restoration_catalog_code text, pricing_unit_snapshot text,
      quantity numeric, unit_price numeric, line_total numeric, excluded_at timestamptz);
    create table restoration_estimate_lines(project_id uuid, restoration_catalog_code text, unit text,
      quantity numeric, unit_price numeric, line_total numeric, units numeric, days numeric);
    insert into restoration_projects(id) values ('${p}');
    insert into ops_appointments(id,restoration_project_id) values ('${p}','${p}');
    insert into restoration_areas values
      ('${bed}','${p}',187.7,54.76,null,12),
      ('${bath}','${p}',80,36.25,null,88);
    insert into ops_appointment_line_items values ('${p}','OLD','SF',187.7,1,187.7,null);
  `)
  await db.exec(
    readFileSync(
      new URL(
        '../../../supabase/migrations/20261230210454_restoration_map_quantities.sql',
        import.meta.url,
      ),
      'utf8',
    ),
  )
}, 20000)
afterAll(() => db.close())

it('keeps legacy lines fixed, follows specific rooms through edits and undo, and preserves manual quantities', async () => {
  await db.exec(`
    insert into ops_appointment_line_items(appointment_id,restoration_catalog_code,pricing_unit_snapshot,quantity,unit_price,map_room_ids)
    values ('${p}','FCC','SF',999,1.25,'{${bed}}'), ('${p}','PAD','SF',999,0.5,'{${bed}}'),
           ('${p}','BASE','LF',999,2,'${both}');
    insert into restoration_estimate_lines(project_id,restoration_catalog_code,unit,quantity,unit_price,map_room_ids)
      values ('${p}','FCC','SF',999,2,'${both}');
  `)
  expect(await totals()).toEqual([
    { restoration_catalog_code: 'BASE', quantity: 91.01, line_total: 182.02 },
    { restoration_catalog_code: 'FCC', quantity: 187.7, line_total: 234.63 },
    { restoration_catalog_code: 'OLD', quantity: 187.7, line_total: 187.7 },
    { restoration_catalog_code: 'PAD', quantity: 187.7, line_total: 93.85 },
  ])
  await db.exec(
    `update restoration_areas set floor_sqft=200, plan_perimeter_ft=60 where id='${bed}'`,
  )
  expect((await totals()).map((r) => r.line_total)).toEqual([
    192.5, 250, 187.7, 100,
  ])
  expect(await estimate()).toEqual([{ quantity: 280, line_total: 560 }])
  await db.exec(`
    update ops_appointment_line_items set quantity=133, line_total=66.5 where restoration_catalog_code='PAD';
    update restoration_areas set floor_sqft=187.7,plan_perimeter_ft=54.76 where id='${bed}';
    update restoration_areas set affected_sqft=1000;
  `)
  expect((await totals()).map((r) => r.quantity)).toEqual([
    91.01, 187.7, 187.7, 133,
  ])
  await db.exec(`update ops_appointment_line_items set map_room_ids='{${bath}}' where restoration_catalog_code='PAD';
    update restoration_projects set estimate_signed_at=now();
    update restoration_areas set floor_sqft=90 where id='${bath}'`)
  expect((await totals()).map((r) => r.quantity)).toEqual([
    91.01, 187.7, 187.7, 90,
  ])
  expect(await estimate()).toEqual([{ quantity: 267.7, line_total: 535.4 }])
  await db.exec(`update restoration_projects set invoice_id=id;
    update restoration_areas set floor_sqft=300,plan_perimeter_ft=400`)
  expect((await totals()).map((r) => r.quantity)).toEqual([
    91.01, 187.7, 187.7, 90,
  ])
  await db.exec('update restoration_projects set invoice_id=null')
})

it('rejects unrelated or duplicate rooms and non-measured units', async () => {
  for (const [unit, ids] of [
    ['SF', p],
    ['LF', bed + ',' + bed],
    ['EA', bed],
    ['HR', bath],
    ['SF', ''],
  ]) {
    await expect(
      db.exec(`insert into ops_appointment_line_items(appointment_id,restoration_catalog_code,pricing_unit_snapshot,quantity,unit_price,map_room_ids)
      values ('${p}','X','${unit}',3,1,'{${ids}}')`),
    ).rejects.toThrow(/room|measurement/i)
  }
})

it('removes deleted rooms from a selection, keeping the last amount if none remain', async () => {
  await db.exec(`begin;
    update restoration_projects set estimate_signed_at=null;
    update restoration_areas set floor_sqft=75 where id='${bath}';
    delete from restoration_areas where id='${bed}';`)
  expect(await estimate()).toEqual([{ quantity: 75, line_total: 150 }])
  await db.exec(`delete from restoration_areas where id='${bath}'`)
  expect(await estimate()).toEqual([{ quantity: 75, line_total: 150 }])
  expect(
    (await db.query('select map_room_ids from restoration_estimate_lines'))
      .rows,
  ).toEqual([{ map_room_ids: null }])
  await db.exec('rollback')
})
