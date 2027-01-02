// @vitest-environment node
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import {
  moistureBandForPoint,
  revisedDryStandard,
} from './restoration-moisture'

it('assigns the drywall target prospectively and keeps a measured override separate', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create table restoration_reading_points (id text primary key, material text, dry_standard numeric);
      insert into restoration_reading_points values ('old', 'Drywall', null), ('legacy', 'Drywall', 8);
    `)
    await db.exec(
      readFileSync(
        new URL(
          '../../../supabase/migrations/20270102055335_restoration_drywall_target.sql',
          import.meta.url,
        ),
        'utf8',
      ),
    )
    await db.exec(`
      insert into restoration_reading_points (id, material, dry_standard) values
        ('wall', 'Drywall', null), ('framing', 'Framing', 10), ('plaster', 'Plaster', null);
    `)
    const query = () =>
      db
        .query(
          'select id, dry_standard as benchmark, dry_standard_source as source from restoration_reading_points order by id',
        )
        .then((result) => result.rows)
    expect(await query()).toEqual([
      { id: 'framing', benchmark: '10', source: null },
      { id: 'legacy', benchmark: '8', source: null },
      { id: 'old', benchmark: null, source: null },
      { id: 'plaster', benchmark: null, source: null },
      { id: 'wall', benchmark: '10', source: 'drywall_default' },
    ])
    await db.exec(`
      update restoration_reading_points set dry_standard = 11.5, dry_standard_source = 'field_measurement' where id = 'wall';
    `)
    expect((await query()).at(-1)).toEqual({
      id: 'wall',
      benchmark: '11.5',
      source: 'drywall_measured',
    })
    await db.exec(
      "update restoration_reading_points set material = 'Plaster' where id = 'wall'",
    )
    expect((await query()).at(-1)).toEqual({
      id: 'wall',
      benchmark: null,
      source: null,
    })
  } finally {
    await db.close()
  }
})

it('saves a benchmark of 10 only when a technician enters a measurement', () => {
  expect(revisedDryStandard('', 10, 'drywall_default')).toBeUndefined()
  expect(revisedDryStandard('10', 10, 'drywall_default')).toBe('10')
  expect(revisedDryStandard('10', 10, 'drywall_measured')).toBeUndefined()
})

it('shows unverified older drywall as unknown and leaves recorded legacy benchmarks in place', () => {
  expect(
    moistureBandForPoint(6, { material: 'Drywall', dry_standard: null }),
  ).toBe('unknown')
  expect(
    moistureBandForPoint(11, { material: 'Drywall', dry_standard: 10 }),
  ).toBe('dry')
  expect(
    moistureBandForPoint(11, {
      material: 'Drywall',
      dry_standard: 10,
      dry_standard_source: 'drywall_default',
    }),
  ).toBe('drying')
})
