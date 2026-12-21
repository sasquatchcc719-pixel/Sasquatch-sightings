// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('keeps battery_bank samples independent and forbids public reads and direct writes', async () => {
  const db = new PGlite()
  try {
    await db.exec(
      'create role anon; create role authenticated; create role service_role bypassrls;',
    )
    await db.exec(
      await readFile(
        'supabase/migrations/20261221035448_add_property_battery_bank_latest.sql',
        'utf8',
      ),
    )
    const now = new Date().toISOString()
    const old = new Date(Date.now() - 30000).toISOString()
    const readings = {
      source_kind: 'ess_host_bank_bms',
      individual_packs: false,
      unit: 1,
      map_id: 1,
      voltage_v: 52.45,
      soc_pct: 48,
      temperature_c: 22,
      current_a: -2.6,
      remaining_ah: 194.6,
      full_ah: 400,
      error_raw: 0,
      warning_raw: 0,
    }

    await db.exec('set role service_role')
    const ingest = async (at: string) =>
      (
        await db.query<{ result: { updated: boolean } }>(
          'select ingest_property_battery_bank($1, $2) as result',
          [at, readings],
        )
      ).rows[0].result
    expect(await ingest(now)).toEqual({ ok: true, updated: true })
    expect(await ingest(now)).toEqual({ ok: true, updated: false })
    expect(await ingest(old)).toEqual({ ok: true, updated: false })
    const rows = (
      await db.query<{ readings: unknown }>(
        'select readings from property_battery_bank_latest',
      )
    ).rows
    expect(rows).toEqual([{ readings }])
    await expect(
      db.exec('delete from property_battery_bank_latest'),
    ).rejects.toThrow(/permission denied/)
    await expect(
      db.exec('update property_battery_bank_latest set readings = readings'),
    ).rejects.toThrow(/permission denied/)
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role)
      await expect(
        db.query('select * from property_battery_bank_latest'),
      ).rejects.toThrow(/permission denied/)
      await expect(ingest(now)).rejects.toThrow(/permission denied/)
    }
  } finally {
    await db.close()
  }
})
