// In-memory PostgreSQL only. Run with node scripts/test-publishing-telegram-approval.mjs.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const owner = '11111111-1111-4111-8111-111111111111'
const otherOwner = '11222222-1111-4111-8111-111111111111'
const review = '22222222-2222-4222-8222-222222222222'
const drafts = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    channel: 'facebook',
    target: '55555555-5555-4555-8555-555555555555',
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    channel: 'instagram',
    target: '66666666-6666-4666-8666-666666666666',
  },
]

const migrations = new URL('../supabase/migrations/', import.meta.url)
const read = async (sql, params) => (await db.query(sql, params)).rows[0]

async function addOwner(id, scopes = ['content:publish']) {
  await db.query("insert into public.staff_users values ($1, 'owner', true)", [
    id,
  ])
  await db.query(
    'insert into public.mcp_authorized_users (user_id, scopes) values ($1, $2)',
    [id, scopes],
  )
}

async function press({
  decision = 'approve',
  chatId = 321,
  userId = 321,
  messageId = 12,
  callback = 'callback-1',
} = {}) {
  await db.exec('set local role service_role')
  return (
    await read(
      'select public.resolve_publishing_telegram_review($1,$2,$3,$4,$5,$6) as result',
      [review, chatId, userId, messageId, callback, decision],
    )
  ).result
}

const receipt = () =>
  read(
    'select status, decided_callback_id, decided_by_telegram_user_id from public.content_publishing_telegram_reviews',
  )

async function assertBothDraft() {
  const { count } = await read(`
    select count(*)::int from public.content_publishing_drafts
    where status = 'draft' and approved_by is null and scheduled_at is null
  `)
  assert.equal(count, 2)
}

async function check(
  name,
  run,
  { mock = false, expired = false, sending = false } = {},
) {
  await db.exec('begin')
  try {
    await addOwner(owner)
    for (const { id, channel, target } of drafts) {
      const destination = {
        revision: target,
        accountId: `${channel}-account`,
        accountLabel: channel,
        channelLabel: channel,
        mode: mock ? 'mock' : 'api',
        composerUrl: 'https://example.com/',
      }
      await db.query(
        `
        insert into public.content_publishing_destinations
          (channel, revision, channel_label, account_id, account_label, composer_url, connector, updated_by)
        values ($1, $2, $1, $3, $1, 'https://example.com/', 'api', $4)
      `,
        [channel, target, destination.accountId, owner],
      )
      await db.query(
        `
        insert into public.content_publishing_drafts
          (id, test_mode, channel, source_date, source_revision, media_path, media_kind,
           destination, caption, title, link, visibility)
        values ($1, $2, $3, '2026-12-07', $4, 'same.mp4', 'video', $5, $6, 'Test title', $7, $8)
      `,
        [
          id,
          mock,
          channel,
          owner,
          destination,
          `Exact ${channel}`,
          channel === 'instagram' ? 'https://example.com/next' : null,
          mock ? 'private' : 'public',
        ],
      )
    }
    await db.query(
      `
      insert into public.content_publishing_telegram_reviews
        (id, request_key, owner_id, test_mode, items, telegram_chat_id, telegram_user_id,
         telegram_message_id, status, expires_at)
      select $1, 'bundle', $2, $3,
        jsonb_agg(jsonb_build_object('id', id, 'revision', revision, 'channel', channel,
          'destination', destination, 'mediaPath', media_path, 'mediaKind', media_kind,
          'title', title, 'caption', caption, 'link', link)),
        321, 321, $4, $5, now() + $6::interval
      from public.content_publishing_drafts
    `,
      [
        review,
        owner,
        mock,
        sending ? null : 12,
        sending ? 'sending' : 'pending',
        expired ? '-1 minute' : '15 minutes',
      ],
    )
    await run()
    console.log('PASS', name)
  } finally {
    await db.exec('rollback')
  }
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.staff_users (user_id uuid primary key, role text not null, is_active boolean not null);
    create table public.mcp_authorized_users (user_id uuid primary key, scopes text[] not null, revoked_at timestamptz);
    grant select, update on public.staff_users to service_role;
    grant select on public.mcp_authorized_users to service_role;
  `)
  for (const migration of [
    '20261203212152_add_content_publishing_queue.sql',
    '20261208000044_add_publishing_telegram_approval.sql',
  ]) {
    await db.exec(await readFile(new URL(migration, migrations), 'utf8'))
  }

  for (const mock of [false, true]) {
    await check(
      `approves the ${mock ? 'synthetic private' : 'regular'} pair atomically and only once`,
      async () => {
        assert.equal(
          (await read('select public.publishing_telegram_owner() as owner'))
            .owner,
          owner,
        )
        assert.equal(await press(), 'approved')
        const { count } = await read(
          `
        select count(*)::int from public.content_publishing_drafts
        where status = 'approved' and approved_by = $1 and approved_revision = revision
          and version = 1 and scheduled_at is null and attempted_at is null and platform_id is null
      `,
          [owner],
        )
        assert.equal(count, 2)
        assert.equal(await press({ callback: 'callback-2' }), 'already_handled')
        assert.deepEqual(await receipt(), {
          status: 'approved',
          decided_callback_id: 'callback-1',
          decided_by_telegram_user_id: 321,
        })
      },
      { mock },
    )
  }

  await check(
    'concurrent delivery attempts cannot duplicate a terminal or active request',
    async () => {
      const resend = (attempt) =>
        db.query(
          `
      insert into public.content_publishing_telegram_reviews
        (request_key, attempt, owner_id, test_mode, items, telegram_chat_id, telegram_user_id, expires_at)
      select request_key, $1, owner_id, test_mode, items, telegram_chat_id, telegram_user_id, expires_at
      from public.content_publishing_telegram_reviews where id = $2
    `,
          [attempt, review],
        )
      await db.query(
        "update public.content_publishing_telegram_reviews set status = 'delivery_failed' where id = $1",
        [review],
      )
      await db.exec('savepoint duplicate_attempt')
      await assert.rejects(resend(0), { code: '23505' })
      await db.exec('rollback to duplicate_attempt')
      await resend(1)
      await db.exec('savepoint duplicate_active_request')
      await assert.rejects(resend(2), { code: '23505' })
      await db.exec('rollback to duplicate_active_request')
      await assertBothDraft()
    },
  )

  await check(
    'wrong Telegram chat, owner, message, and action cannot approve',
    async () => {
      for (const wrong of [
        { chatId: 999 },
        { userId: 999 },
        { messageId: 13 },
        { decision: 'post' },
      ]) {
        assert.equal(await press(wrong), 'invalid')
      }
      await assertBothDraft()
      assert.equal((await receipt()).status, 'pending')
    },
  )

  await check(
    'expired request leaves both drafts untouched',
    async () => {
      assert.equal(await press(), 'expired')
      await assertBothDraft()
      assert.equal((await receipt()).status, 'expired')
    },
    { expired: true },
  )

  await check('a decline is final and approves neither draft', async () => {
    assert.equal(await press({ decision: 'decline' }), 'declined')
    assert.equal(await press(), 'already_handled')
    await assertBothDraft()
    assert.equal((await receipt()).status, 'declined')
  })

  await check(
    'an unbound message cannot approve',
    async () => {
      assert.equal(await press(), 'not_ready')
      await assertBothDraft()
    },
    { sending: true },
  )

  for (const [change, sql, bind] of [
    [
      'draft revision',
      'update public.content_publishing_drafts set revision = gen_random_uuid() where id = $1',
      drafts[1].id,
    ],
    [
      'caption',
      "update public.content_publishing_drafts set caption = 'Changed caption' where id = $1",
      drafts[1].id,
    ],
    [
      'destination revision',
      'update public.content_publishing_destinations set revision = gen_random_uuid() where channel = $1',
      drafts[1].channel,
    ],
  ]) {
    await check(`one changed ${change} rejects the entire pair`, async () => {
      await db.query(sql, [bind])
      assert.equal(await press(), 'stale')
      await assertBothDraft()
      assert.equal((await receipt()).status, 'stale')
    })
  }

  for (const [reason, setup, expectedOwner] of [
    [
      'inactive staff owner',
      () =>
        db.query(
          'update public.staff_users set is_active = false where user_id = $1',
          [owner],
        ),
      null,
    ],
    [
      'revoked grant',
      () =>
        db.query(
          'update public.mcp_authorized_users set revoked_at = now() where user_id = $1',
          [owner],
        ),
      null,
    ],
    [
      'grant missing publishing scope',
      () =>
        db.query(
          "update public.mcp_authorized_users set scopes = array['business:read'] where user_id = $1",
          [owner],
        ),
      null,
    ],
    ['multiple eligible owners', () => addOwner(otherOwner), null],
    [
      'a different eligible owner',
      async () => {
        await db.query(
          'delete from public.mcp_authorized_users where user_id = $1',
          [owner],
        )
        await addOwner(otherOwner)
      },
      otherOwner,
    ],
  ]) {
    await check(`${reason} rejects the entire pair`, async () => {
      await setup()
      assert.equal(
        (await read('select public.publishing_telegram_owner() as owner'))
          .owner,
        expectedOwner,
      )
      assert.equal(await press(), 'stale')
      await assertBothDraft()
      assert.equal((await receipt()).status, 'stale')
    })
  }

  for (const role of ['anon', 'authenticated', 'service_role']) {
    const allowed = role === 'service_role'
    assert.deepEqual(
      await read(
        `
      select has_function_privilege($1, 'public.publishing_telegram_owner()', 'execute') as owner_lookup,
        has_function_privilege($1, 'public.resolve_publishing_telegram_review(uuid,bigint,bigint,bigint,text,text)', 'execute') as approval,
        has_table_privilege($1, 'public.content_publishing_telegram_reviews', 'select') as audit_read,
        has_table_privilege($1, 'public.content_publishing_telegram_reviews', 'delete') as audit_delete
    `,
        [role],
      ),
      {
        owner_lookup: allowed,
        approval: allowed,
        audit_read: allowed,
        audit_delete: false,
      },
    )
  }
  console.log(
    'PASS only service role can look up owners or resolve reviews, and audit deletion is denied',
  )
} finally {
  await db.close()
}
