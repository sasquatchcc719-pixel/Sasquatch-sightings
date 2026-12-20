// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('retains actual UV peaks permanently, backfills only numeric observations and keeps archive access scoped', async () => {
  const db = new PGlite()
  const now = Date.now()
  const hour = Math.floor(now / 3600000) * 3600000 - 3600000
  const at = (offset: number) => new Date(hour + offset).toISOString()
  const old = new Date(now - 40 * 86400000).toISOString()
  try {
    await db.exec(
      'create role anon; create role authenticated; create role service_role bypassrls;',
    )
    for (const file of [
      '20261218223232_add_property_weather_latest.sql',
      '20261218225636_add_property_weather_history.sql',
    ])
      await db.exec(await readFile('supabase/migrations/' + file, 'utf8'))
    const insert = async (observed: string, weather: object) =>
      db.query(
        'insert into property_weather_history values (floor(extract(epoch from $1::timestamptz) / 60)::bigint, $1, $2)',
        [observed, weather],
      )
    await insert(old, { uv_index: 7 })
    await insert(at(-7200000), { uv_index: 0 })
    await insert(at(-7140000), { uv_index: 'not a number' })
    await insert(at(-7080000), { uv_index: null })
    await insert(at(-7020000), { uv_index: 31 })
    await insert(at(-6960000), { wind_speed_mps: 3 })
    await insert(at(-6900000), { uv_index: 3 })
    await insert(at(-6840000), { uv_index: 3 })
    await db.exec(
      await readFile(
        'supabase/migrations/20261220231738_add_property_uv_archive.sql',
        'utf8',
      ),
    )
    let saved = (
      await db.query<{
        observed_at: Date
        first_observed_at: Date
        uv_index: string
      }>('select * from property_uv_hourly order by observed_at')
    ).rows
    expect(saved).toHaveLength(2)
    expect(new Date(saved[0].observed_at).toISOString()).toBe(old)
    expect(Number(saved[1].uv_index)).toBe(3)
    expect(new Date(saved[1].observed_at).toISOString()).toBe(at(-6900000))
    expect(new Date(saved[1].first_observed_at).toISOString()).toBe(
      at(-7200000),
    )
    await db.exec('set role service_role')
    const ingest = async (time: string, weather: object) =>
      (
        await db.query<{ result: { updated: boolean } }>(
          'select ingest_property_weather($1, $2) as result',
          [time, { weather }],
        )
      ).rows[0].result
    expect(await ingest(at(10000), { uv_index: 0 })).toEqual({
      ok: true,
      updated: true,
    })
    expect(await ingest(at(20000), { uv_index: 4 })).toEqual({
      ok: true,
      updated: true,
    })
    expect(await ingest(at(30000), { uv_index: 2 })).toEqual({
      ok: true,
      updated: true,
    })
    expect(await ingest(at(40000), { uv_index: 4 })).toEqual({
      ok: true,
      updated: true,
    })
    expect(await ingest(at(40000), { uv_index: 30 })).toEqual({
      ok: true,
      updated: false,
    })
    expect(await ingest(at(15000), { uv_index: 30 })).toEqual({
      ok: true,
      updated: false,
    })
    await ingest(at(50000), { uv_index: 'bad historical string' })
    await ingest(at(60000), { uv_index: 99 })
    await ingest(at(70000), { wind_speed_mps: 2 })
    saved = (
      await db.query<(typeof saved)[0]>(
        'select * from property_uv_hourly order by observed_at',
      )
    ).rows
    expect(saved).toHaveLength(3)
    expect(Number(saved[2].uv_index)).toBe(4)
    expect(new Date(saved[2].observed_at).toISOString()).toBe(at(20000))
    expect(new Date(saved[2].first_observed_at).toISOString()).toBe(at(10000))
    expect(
      (
        await db.query(
          'select * from property_weather_history where observed_at = $1',
          [old],
        )
      ).rows,
    ).toHaveLength(0)
    expect(
      (
        await db.query(
          'select * from property_uv_hourly where observed_at = $1',
          [old],
        )
      ).rows,
    ).toHaveLength(1)
    for (const range of ['week', 'month', 'year', 'all']) {
      const data = (
        await db.query<{
          result: {
            range: string
            sample_period: string
            points: { observed_at: string; uv_index: number }[]
          }
        }>('select read_property_uv_history($1, $2) as result', [
          range,
          new Date(now).toISOString(),
        ])
      ).rows[0].result
      expect(data.range).toBe(range)
      expect(data.sample_period).toBe(
        range === 'year' ? 'day' : range === 'all' ? 'month' : 'hour',
      )
      expect(data.points.length).toBeGreaterThan(0)
      for (const point of data.points)
        expect(
          saved.some(
            (row) =>
              new Date(row.observed_at).getTime() ===
                Date.parse(point.observed_at) &&
              Number(row.uv_index) === point.uv_index,
          ),
        ).toBe(true)
      if (range === 'year' || range === 'all')
        expect(
          data.points.some(
            (point) => Date.parse(point.observed_at) === Date.parse(old),
          ),
        ).toBe(true)
    }
    await expect(db.exec('delete from property_uv_hourly')).rejects.toThrow(
      /permission denied/,
    )
    await expect(
      db.exec('update property_uv_hourly set uv_index = 0'),
    ).rejects.toThrow(/permission denied/)
    for (const role of ['anon', 'authenticated']) {
      await db.exec('reset role; set role ' + role)
      await expect(
        db.query('select * from property_uv_hourly'),
      ).rejects.toThrow(/permission denied/)
      await expect(
        db.query('select read_property_uv_history($1, $2)', [
          'all',
          new Date(now).toISOString(),
        ]),
      ).rejects.toThrow(/permission denied/)
    }
  } finally {
    await db.close()
  }
})
