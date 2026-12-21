// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('archives only actual accepted minute samples and keeps reads and writes private', async () => {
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
    const base = Math.floor(Date.now() / 60000) * 60000 - 600000
    const at = (offset: number) => new Date(base + offset).toISOString()
    const readings = {
      soc_pct: 48,
      current_a: -2.6,
      voltage_v: 52.4,
      temperature_c: 22,
    }
    const ingest = (offset: number, values = readings) =>
      db.query<{ result: { updated: boolean } }>(
        'select ingest_property_battery_bank($1, $2) as result',
        [at(offset), values],
      )
    await db.exec('set role service_role')
    await ingest(0)
    await db.exec('reset role')
    await db.exec(
      await readFile(
        'supabase/migrations/20261221043153_add_property_battery_bank_history.sql',
        'utf8',
      ),
    )
    await db.exec('set role service_role')
    await ingest(10000, { ...readings, soc_pct: 99 })
    await ingest(60000, { ...readings, soc_pct: 0, current_a: 0 })
    await ingest(180000, { ...readings, current_a: 3.5 })
    await ingest(180000, { ...readings, soc_pct: 100 })
    await ingest(120000, { ...readings, soc_pct: 100 }) // Out-of-order sample never became latest.
    const saved = (
      await db.query<{ soc_pct: number; current_a: number }>(
        'select soc_pct, current_a from property_battery_bank_history order by minute_slot',
      )
    ).rows
    expect(saved).toHaveLength(3)
    expect(saved.map((p) => p.soc_pct)).toEqual([48, 0, 48])
    const read = async (hours: number) =>
      (
        await db.query<{
          result: {
            hours: number
            points: { observed_at: string; soc_pct: number }[]
          }
        }>('select read_property_battery_bank_history($1, $2) as result', [
          hours,
          at(240000),
        ])
      ).rows[0].result
    expect((await read(24)).points.map((p) => p.soc_pct)).toEqual([48, 0, 48])
    for (const hours of [168, 720, 8760]) {
      const result = await read(hours)
      expect(result.hours).toBe(hours)
      expect(result.points.length).toBeGreaterThan(0)
      for (const p of result.points)
        expect([at(0), at(60000), at(180000)]).toContain(
          new Date(p.observed_at).toISOString(),
        )
    }
    await expect(read(1)).rejects.toThrow(/Invalid battery history/)
    await expect(
      db.exec('delete from property_battery_bank_history'),
    ).rejects.toThrow(/permission denied/)
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role)
      await expect(
        db.query('select * from property_battery_bank_history'),
      ).rejects.toThrow(/permission denied/)
      await expect(read(24)).rejects.toThrow(/permission denied/)
    }
  } finally {
    await db.close()
  }
})
