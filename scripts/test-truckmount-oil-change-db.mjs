import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const [assetId, ruleId, userId, otherRuleId] = Array.from(
  { length: 4 },
  randomUUID,
)
const migrations = new URL('../supabase/migrations/', import.meta.url)

async function applyMigration(file) {
  await db.exec(await readFile(new URL(file, migrations), 'utf8'))
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
  `)
  await applyMigration('20260723230000_add_fleet_maintenance.sql')
  await db.query('insert into auth.users values ($1)', [userId])
  await db.query(
    `
    insert into fleet_assets (id, name, asset_type, meter_type, current_meter)
    values ($1, 'Sapphire Scientific 370SS', 'truckmount', 'hours', 1536)
  `,
    [assetId],
  )
  await db.query(
    `
    insert into maintenance_rules (id, asset_id, task_name, interval_unit, interval_value, last_done_meter)
    values ($1, $3, 'Engine oil & filter: change', 'hours', 100, 1420),
           ($2, $3, 'Check belts', 'hours', 100, 0)
  `,
    [ruleId, otherRuleId, assetId],
  )

  const addReminder = (reading) =>
    db.query(
      `
    insert into maintenance_tasks (rule_id, asset_id, title, meter_at_trigger)
    values ($1, $2, 'Oil reminder', $3) returning id
  `,
      [ruleId, assetId, reading],
    )
  const {
    rows: [existingTask],
  } = await addReminder(1525)
  await applyMigration('20261201003021_log_truckmount_oil_change.sql')

  const record = async (reading, rule = ruleId) => {
    const { rows } = await db.query(
      'select record_truckmount_oil_change($1, $2, $3) as result',
      [rule, reading, userId],
    )
    return rows[0].result
  }

  await assert.rejects(
    db.query(
      "update maintenance_tasks set status = 'completed' where id = $1",
      [existingTask.id],
    ),
    { code: '22023' },
  )
  assert.deepEqual(await record(1535.5), {
    lastMeter: 1535.5,
    currentMeter: 1536,
    nextMeter: 1635.5,
  })
  const taskHistory = async () =>
    (
      await db.query(
        `
    select id, status, completed_meter::float8, completed_by, completed_at
    from maintenance_tasks where rule_id = $1 order by completed_at
  `,
        [ruleId],
      )
    ).rows
  const [completed] = await taskHistory()
  assert.equal(completed.id, existingTask.id)
  assert.equal(completed.status, 'completed')
  assert.equal(completed.completed_meter, 1535.5)
  assert.equal(completed.completed_by, userId)
  assert.ok(completed.completed_at)

  await record(1535.5)
  assert.deepEqual(await taskHistory(), [completed])
  assert.equal((await addReminder(1536)).rows.length, 0)
  await assert.rejects(record(1535), { code: '22023' })
  await assert.rejects(record('NaN'), { code: '22023' })
  await assert.rejects(record(1540, otherRuleId), { code: 'P0002' })

  assert.deepEqual(await record(1540), {
    lastMeter: 1540,
    currentMeter: 1540,
    nextMeter: 1640,
  })
  assert.equal((await taskHistory()).length, 2)
  const {
    rows: [log],
  } = await db.query('select reading::float8, user_id from asset_meter_logs')
  assert.deepEqual(log, { reading: 1540, user_id: userId })
  assert.equal((await addReminder(1640)).rows.length, 1)
  assert.equal((await addReminder(1640)).rows.length, 0)

  await db.exec('set role authenticated')
  await assert.rejects(record(1640), { code: '42501' })
} finally {
  await db.close()
}
console.log('Truckmount oil change database checks passed')
