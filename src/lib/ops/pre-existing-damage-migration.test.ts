// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('creates a private photo bucket and excludes it from direct client storage access', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create schema storage;
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table storage.buckets (
        id text primary key, name text, public boolean,
        file_size_limit bigint, allowed_mime_types text[]
      );
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated, service_role;
      grant all on storage.objects to anon, authenticated, service_role;
      create policy legacy_access on storage.objects for all using (true) with check (true);
      insert into storage.buckets (id, name, public) values ('job-capture', 'job-capture', false);
    `)
    await db.exec(
      await readFile(
        'supabase/migrations/20261215190000_add_private_pre_existing_damage.sql',
        'utf8',
      ),
    )
    expect(
      (
        await db.query(
          "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'job-pre-existing-damage'",
        )
      ).rows,
    ).toEqual([
      {
        public: false,
        file_size_limit: 50_000_000,
        allowed_mime_types: [
          'image/jpeg',
          'image/png',
          'image/webp',
          'image/heic',
          'image/heif',
        ],
      },
    ])

    await db.exec(`
      set role service_role;
      insert into storage.objects values ('job-pre-existing-damage', 'fixture.png'), ('job-capture', 'fixture.mp4');
      reset role;
    `)
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`)
      expect((await db.query('select name from storage.objects')).rows).toEqual(
        [{ name: 'fixture.mp4' }],
      )
      expect(
        (
          await db.query(
            "delete from storage.objects where bucket_id = 'job-pre-existing-damage' returning name",
          )
        ).rows,
      ).toEqual([])
      await expect(
        db.query(
          "insert into storage.objects values ('job-pre-existing-damage', 'another.png')",
        ),
      ).rejects.toThrow(/row-level security/)
    }
    await db.exec('set role service_role')
    expect(
      (
        await db.query(
          "delete from storage.objects where bucket_id = 'job-pre-existing-damage' returning name",
        )
      ).rows,
    ).toEqual([{ name: 'fixture.png' }])
  } finally {
    await db.close()
  }
})
