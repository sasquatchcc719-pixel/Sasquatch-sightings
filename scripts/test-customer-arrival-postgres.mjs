// Local PostgreSQL only; no credentials, network calls or customer messages.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
const { PGlite } = await import(
  process.env.PGLITE_MODULE || '@electric-sql/pglite'
)
const db = new PGlite()
const migration = (name) =>
  readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8')
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table fleet_trackers(id uuid primary key,enabled boolean,gps_fix boolean,last_seen_at timestamptz,gps_at timestamptz,latitude float8,longitude float8,satellites int);
    create table staff_users(id uuid primary key,user_id uuid,is_active boolean,display_name text,profile_image_url text);
    create table fleet_dispatch_tracking(tracker_id uuid primary key,staff_user_id uuid,enabled_at timestamptz);
    create table ops_appointments(id uuid primary key,customer_id uuid,service_address_id uuid,status text,on_my_way_at timestamptz,parked_at timestamptz,appointment_date date,arrived_at timestamptz,job_started_at timestamptz,assigned_staff_user_id uuid,start_time time);
    create table fleet_tracker_points(tracker_id uuid,recorded_at timestamptz,latitude float8,longitude float8,speed_mps float8,satellites int);
    create table fleet_job_visits(appointment_id uuid,tracker_id uuid,arrived_at timestamptz);
  `)
  const journeys = await migration(
    '20261020041954_add_private_vehicle_job_journeys.sql',
  )
  await db.exec(
    journeys.match(/create function public\.fleet_distance_m[\s\S]*?\$\$;/)[0],
  )
  await db.exec(await migration('20261113011727_customer_arrival_tracking.sql'))
  await db.exec(
    await migration('20261113013132_customer_arrival_technician.sql'),
  )
  const van = randomUUID(),
    david = randomUUID(),
    customer = randomUUID(),
    address = randomUUID(),
    job = randomUUID()
  const hash = 'a'.repeat(64)
  async function reset() {
    await db.exec(
      'truncate customer_arrival_links,fleet_tracker_points,fleet_job_visits,ops_appointments,fleet_dispatch_tracking,fleet_trackers,staff_users cascade',
    )
    await db.query(
      "insert into staff_users values($1,$1,true,'David Test',null)",
      [david],
    )
    await db.query(
      'insert into fleet_trackers values($1,true,true,now(),now(),39,-104,null)',
      [van],
    )
    await db.query(
      "insert into fleet_dispatch_tracking values($1,$2,now()-interval '1 hour')",
      [van, david],
    )
    await db.query(
      `insert into ops_appointments values($1,$2,$3,'on_my_way',now()-interval '5 minutes',null,(now() at time zone 'America/Denver')::date,null,null,$4,'09:00')`,
      [job, customer, address, david],
    )
  }
  const open = async () =>
    (
      await db.query(
        `select open_customer_arrival_link(id,on_my_way_at,service_address_id,customer_id,39.02,-104,$2) opened from ops_appointments where id=$1`,
        [job, hash],
      )
    ).rows[0].opened
  const read = async () =>
    (await db.query('select * from read_customer_arrival_link($1)', [hash]))
      .rows[0]
  async function point(satellites = null, secondsAgo = 0) {
    await db.query(
      "insert into fleet_tracker_points values($1,now()-$2*interval '1 second',39.02,-104,0,$3)",
      [van, secondsAgo, satellites],
    )
  }
  // Reproduce the installed SIM7670G receiver: fix and coordinates, no count.
  await reset()
  assert.equal(await open(), true)
  assert.equal(
    (await read()).status,
    'waiting',
    'original SQL rejects count-less valid fixes',
  )
  await db.exec(
    await migration(
      '20261212051117_allow_arrival_tracking_without_satellite_counts.sql',
    ),
  )
  assert.equal((await read()).status, 'en_route')
  assert.equal((await read()).technician_first_name, 'David')
  console.log(
    'PASS valid count-less GPS fixes produce a technician arrival route',
  )

  for (const [change, expected] of [
    ['update fleet_trackers set satellites=4', 'en_route'],
    ['update fleet_trackers set satellites=3', 'waiting'],
    [
      "update fleet_trackers set last_seen_at=now()-interval '1 minute'",
      'waiting',
    ],
    ["update fleet_trackers set gps_at=now()-interval '1 minute'", 'waiting'],
    ["update fleet_trackers set gps_at=now()+interval '1 minute'", 'waiting'],
    ['update fleet_trackers set gps_fix=false', 'waiting'],
    ['update fleet_trackers set latitude=0,longitude=0', 'waiting'],
    ['update fleet_dispatch_tracking set staff_user_id=null', 'ended'],
    ['update fleet_dispatch_tracking set enabled_at=now()', 'ended'],
    ["update ops_appointments set status='cancelled'", 'ended'],
    ["update ops_appointments set status='in_progress'", 'arrived'],
    [
      "update customer_arrival_links set started_at=now()-interval '3 hours'",
      'ended',
    ],
  ]) {
    await reset()
    assert.equal(await open(), true)
    await db.exec(change)
    const row = await read()
    assert.equal(row.status, expected, change)
    if (expected !== 'en_route')
      assert.equal(row.latitude, null, 'withhold vehicle coordinates')
  }
  console.log(
    'PASS explicit weak fixes, stale/future GPS, closed jobs and driver changes remain protected',
  )

  await reset()
  await open()
  await point()
  assert.equal(
    (await read()).status,
    'arrived',
    'count-less stopped fix closes live link at destination',
  )
  await reset()
  await point()
  assert.equal(
    await open(),
    false,
    'do not create a link after GPS already shows arrival',
  )
  await reset()
  await open()
  await point(3)
  assert.equal(
    (await read()).status,
    'en_route',
    'weak point cannot declare arrival',
  )
  await reset()
  await open()
  await point(null, 600)
  assert.equal(
    (await read()).status,
    'en_route',
    'pre-trip backlog cannot declare arrival',
  )
  console.log(
    'PASS arrival detection accepts count-less fixes without accepting weak or pre-trip observations',
  )

  await db.exec('set role authenticated')
  await assert.rejects(
    db.query('select * from read_customer_arrival_link($1)', [hash]),
    (e) => e.code === '42501',
  )
  await db.exec('reset role')
  console.log('PASS arrival database functions remain service-role only')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await db.close()
}
