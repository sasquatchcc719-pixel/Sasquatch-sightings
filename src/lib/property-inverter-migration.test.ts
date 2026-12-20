// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('keeps inverter samples independent and forbids public reads and direct writes', async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'create role anon; create role authenticated; create role service_role bypassrls;',
    )
    await db.exec(
      await readFile(
        'supabase/migrations/20261220230058_add_property_inverter_latest.sql',
        'utf8',
      ),
    )
    const now = new Date().toISOString()
    const old = new Date(Date.now() - 30000).toISOString()
    const readings = {
      battery_voltage_v: 52.6,
      inverter_soc_pct: 100,
      inverter_temperature_c: 31.4,
      dc_dc_temperature_c: 32.6,
    }
    await db.exec('set role service_role')
    const ingest = async (at: string) =>
      (
        await db.query<{ result: { updated: boolean } }>(
          'select ingest_property_inverter($1, $2) as result',
          [at, readings],
        )
      ).rows[0].result
    expect(await ingest(now)).toEqual({ ok: true, updated: true })
    expect(await ingest(now)).toEqual({ ok: true, updated: false })
    expect(await ingest(old)).toEqual({ ok: true, updated: false })
    const rows = (
      await db.query<{ readings: unknown }>(
        'select readings from property_inverter_latest',
      )
    ).rows
    expect(rows).toEqual([{ readings }])
    await expect(
      db.exec('delete from property_inverter_latest'),
    ).rejects.toThrow(/permission denied/)
    await expect(
      db.exec('update property_inverter_latest set readings = readings'),
    ).rejects.toThrow(/permission denied/)
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role)
      await expect(
        db.query('select * from property_inverter_latest'),
      ).rejects.toThrow(/permission denied/)
      await expect(ingest(now)).rejects.toThrow(/permission denied/)
    }
  } finally {
    await db.close()
  }
})
