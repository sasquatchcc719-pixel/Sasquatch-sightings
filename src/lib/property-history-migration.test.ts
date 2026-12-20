// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('samples a full month below the row cap using real timestamps and service-only access', async () => {
  const db = new PGlite()
  const now = '2026-12-20T04:32:30Z'
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table property_weather_history (observed_at timestamptz, weather jsonb);
      alter table property_weather_history enable row level security;
      grant select on property_weather_history to service_role;
    `)
    await db.exec(
      await readFile(
        'supabase/migrations/20261220043239_add_property_weather_long_history.sql',
        'utf8',
      ),
    )
    await db.query(
      `
      insert into property_weather_history
      select at, '{"outdoor_temperature_c":0,"wind_speed_mps":0,"daily_rain_mm":0}'::jsonb
      from generate_series($1::timestamptz - interval '31 days', $1::timestamptz + interval '2 minutes', interval '1 minute') at
    `,
      [now],
    )
    await db.exec('set role service_role')
    for (const hours of [168, 720]) {
      const { rows } = await db.query<{
        observed_at: Date
        weather: Record<string, number>
      }>('select * from read_property_weather_chart($1, $2)', [hours, now])
      expect(rows.length).toBeGreaterThan(hours)
      expect(rows.length).toBeLessThan(1000)
      const times = rows.map((row) => new Date(row.observed_at).getTime())
      expect(times).toEqual([...times].sort((a, b) => a - b))
      expect(times[0]).toBeGreaterThanOrEqual(
        Date.parse(now) - hours * 3600_000,
      )
      expect(times.at(-1)).toBe(Date.parse(now) + 60_000)
      expect(rows.at(-1)?.weather).toEqual({
        outdoor_temperature_c: 0,
        wind_speed_mps: 0,
        daily_rain_mm: 0,
      })
      // Each sample must be the final original reading in its bucket.
      const { rows: violations } = await db.query(
        `
        select count(*)::int as count from read_property_weather_chart($1, $2) sample
        where not exists (select 1 from property_weather_history h where h.observed_at = sample.observed_at and h.weather = sample.weather)
          or exists (select 1 from property_weather_history h
            where h.observed_at > sample.observed_at and h.observed_at <= $2::timestamptz + interval '1 minute'
              and floor(extract(epoch from h.observed_at) / $3) = floor(extract(epoch from sample.observed_at) / $3))
      `,
        [hours, now, hours === 168 ? 900 : 3600],
      )
      expect(violations).toEqual([{ count: 0 }])
    }
    expect(
      (
        await db.query('select * from read_property_weather_chart(9999, $1)', [
          now,
        ])
      ).rows,
    ).toEqual([])
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`reset role; set role ${role}`)
      await expect(
        db.query('select * from read_property_weather_chart(720, $1)', [now]),
      ).rejects.toThrow(/permission denied/)
    }
  } finally {
    await db.close()
  }
})
