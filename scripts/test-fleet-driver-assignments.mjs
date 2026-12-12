// Local PostgreSQL only: no environment credentials, network or production writes.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const db = new PGlite()
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create table fleet_trackers(id uuid primary key,name text,enabled boolean);
create table staff_users(id uuid primary key,user_id uuid,is_active boolean);
create table ops_service_addresses(id uuid primary key,street_1 text,city text,latitude float8,longitude float8,geocoded_at timestamptz,geocode_source text);
create table ops_appointments(id uuid primary key,appointment_date date,start_time time,assigned_staff_user_id uuid,service_address_id uuid,gps_lat numeric,gps_lng numeric,status text,parked_at timestamptz);
create table fleet_tracker_points(id bigint generated always as identity primary key,tracker_id uuid,recorded_at timestamptz,latitude float8,longitude float8,speed_mps float8,satellites int,seq int unique);`)
for (const file of ['20261020041954_add_private_vehicle_job_journeys.sql','20261020042239_preserve_private_trip_gap_markers.sql','20261204194411_vehicle_driver_assignment.sql','20261211234805_preserve_unassigned_vehicle_bases.sql'])
 await db.exec(await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url),'utf8'))
const truck='00000000-0000-4000-8000-000000000001', van='00000000-0000-4000-8000-000000000002', david='00000000-0000-4000-8000-000000000003', charles='00000000-0000-4000-8000-000000000004'
await db.query("insert into fleet_trackers values ($1,'Truck',true),($2,'Van',true)",[truck,van])
await db.query('insert into staff_users(id,is_active) values($1,true),($2,true)',[david,charles])
await db.query("insert into fleet_dispatch_tracking values($1,$2,'Base',39,-104.8,'2026-10-20T13:00Z')",[truck,david])
const initial=(await db.query('select enabled_at from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].enabled_at
await db.query('select set_fleet_vehicle_driver($1,$2,null)',[truck,david])
assert.equal(String((await db.query('select enabled_at from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].enabled_at),String(initial))
// An already-recorded trip retains its original operator after a move.
await db.query("insert into fleet_job_trips(tracker_id,staff_user_id,tracker_name,origin_label,departed_at,last_observed_at,confirmed,status) values($1,$2,'Truck','Base',now(),now(),true,'arrived')",[truck,david])
await db.query('select set_fleet_vehicle_driver($1,$2,$3)',[van,david,truck])
assert.equal((await db.query('select count(*)::int n from fleet_dispatch_tracking where staff_user_id=$1',[david])).rows[0].n,1)
assert.equal((await db.query('select tracker_id from fleet_dispatch_tracking where staff_user_id=$1',[david])).rows[0].tracker_id,van)
assert.equal((await db.query('select staff_user_id from fleet_job_trips')).rows[0].staff_user_id,david)
await db.query('select set_fleet_vehicle_driver($1,$2,$3)',[truck,charles,van])
await db.query('select set_fleet_vehicle_driver($1,$2,null)',[truck,david])
assert.equal((await db.query('select count(*)::int n from fleet_dispatch_tracking')).rows[0].n,2)
assert.equal((await db.query('select base_label from fleet_dispatch_tracking')).rows[0].base_label,'Base')
// Harry's exact preview is checked under the same reassignment lock.
const snapshot=(await db.query('select tracker_id,staff_user_id,enabled_at from fleet_dispatch_tracking')).rows
await db.query('select set_fleet_vehicle_driver_checked($1,$2,null,$3)',[truck,charles,JSON.stringify(snapshot)])
await assert.rejects(db.query('select set_fleet_vehicle_driver_checked($1,$2,null,$3)',[truck,david,JSON.stringify(snapshot)]),e=>e.code==='40001')
await db.query('select set_fleet_vehicle_driver($1,$2,null)',[truck,david])
// Invalid staff cannot clear an existing assignment; transaction is atomic.
await assert.rejects(db.query('select set_fleet_vehicle_driver($1,$2,null)',[truck,'00000000-0000-4000-8000-000000000099']),e=>e.code==='22023')
assert.equal((await db.query('select staff_user_id from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].staff_user_id,david)
// Taking a winterized vehicle out of use preserves its base and history.
await db.query('select set_fleet_vehicle_driver($1,null,null)',[truck])
assert.equal((await db.query('select staff_user_id from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].staff_user_id,null)
assert.equal((await db.query('select base_label from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].base_label,'Base')
assert.equal((await db.query('select staff_user_id from fleet_job_trips')).rows[0].staff_user_id,david)
const parkedAt=(await db.query('select enabled_at from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].enabled_at
await db.query('select set_fleet_vehicle_driver($1,null,null)',[truck])
assert.equal(String((await db.query('select enabled_at from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].enabled_at),String(parkedAt))
// Raw telemetry must still ingest when no technician is assigned.
await db.query("insert into fleet_tracker_points(tracker_id,recorded_at,latitude,longitude,speed_mps,seq) values($1,now()+interval '1 second',39.02,-104.8,8,1)",[truck])
assert.equal((await db.query('select count(*)::int n from fleet_tracker_points')).rows[0].n,1)
assert.equal((await db.query('select count(*)::int n from fleet_dispatch_state')).rows[0].n,0)
assert.equal((await db.query('select count(*)::int n from fleet_job_trips')).rows[0].n,1)
await db.query('select set_fleet_vehicle_driver($1,$2,null)',[truck,david])
// Meter prompts and writes are scoped to the current physical vehicle.
await db.exec(`create table fleet_assets(id uuid primary key,active boolean,meter_type text,current_meter numeric);
create table asset_meter_logs(asset_id uuid,user_id uuid,reading numeric);`)
await db.exec(await readFile(new URL('../supabase/migrations/20261204195206_vehicle_meter_assignment.sql',import.meta.url),'utf8'))
const machine='00000000-0000-4000-8000-000000000005'
await db.query('update staff_users set user_id=id')
await db.query("insert into fleet_assets values($1,true,'hours',1500,$2)",[machine,truck])
await db.query('select log_assigned_vehicle_meter($1,1501,$2,$2,$3)',[machine,david,truck])
assert.equal(Number((await db.query('select current_meter from fleet_assets')).rows[0].current_meter),1501)
await db.query('select set_fleet_vehicle_driver($1,$2,$3)',[van,david,truck])
await assert.rejects(db.query('select log_assigned_vehicle_meter($1,1502,$2,$2,$3)',[machine,david,truck]),e=>e.code==='22023')
await assert.rejects(db.query('select log_assigned_vehicle_meter($1,1502,$2,$2,$3)',[machine,david,van]),e=>e.code==='22023')
assert.equal((await db.query('select count(*)::int n from asset_meter_logs')).rows[0].n,1)
assert.equal(Number((await db.query('select current_meter from fleet_assets')).rows[0].current_meter),1501)
await db.exec('set role authenticated')
await assert.rejects(db.query('select set_fleet_vehicle_driver($1,$2,null)',[truck,charles]),e=>e.code==='42501')
await db.exec('reset role');
await db.exec(await readFile(new URL('../supabase/migrations/20261212002522_scheduled_vehicle_drivers.sql',import.meta.url),'utf8'))
const today=(await db.query("select (clock_timestamp() at time zone 'America/Denver')::date::text d")).rows[0].d
const tomorrow=(await db.query("select ($1::date+1)::text d",[today])).rows[0].d
const later=(await db.query("select ($1::date+2)::text d",[today])).rows[0].d
const live=async()=> (await db.query('select tracker_id,staff_user_id,enabled_at from fleet_dispatch_tracking order by tracker_id')).rows
const beforePlan=JSON.stringify(await live())
await db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[tomorrow,truck,david])
assert.equal(JSON.stringify(await live()),beforePlan,'future plans never touch live assignments')
assert.equal((await db.query('select staff_user_id from read_fleet_vehicle_driver_plan($1) where tracker_id=$2',[tomorrow,truck])).rows[0].staff_user_id,david)
assert.equal((await db.query('select staff_user_id from read_fleet_vehicle_driver_plan($1) where tracker_id=$2',[later,van])).rows[0].staff_user_id,david,'next unplanned day uses the default van')
await db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[today,truck,david])
assert.equal((await db.query('select staff_user_id from fleet_dispatch_tracking where tracker_id=$1',[truck])).rows[0].staff_user_id,david)
await assert.rejects(db.query('select log_assigned_vehicle_meter($1,1502,$2,$2,$3)',[machine,david,van]),e=>e.code==='22023')
const unchanged=JSON.stringify(await live())
await db.query('select apply_fleet_vehicle_driver_day()')
assert.equal(JSON.stringify(await live()),unchanged,'repeated activation does not interrupt trips')
const planned=(await db.query('select * from read_fleet_vehicle_driver_plan($1)',[tomorrow])).rows
await db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[tomorrow,truck,charles])
await assert.rejects(db.query('select set_fleet_vehicle_driver_day($1,$2,$3,null,$4)',[tomorrow,truck,david,JSON.stringify(planned)]),e=>e.code==='40001')
await db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[today,van,charles])
await db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[today,van,david])
assert.equal((await db.query('select count(*)::int n from fleet_dispatch_tracking where staff_user_id=$1',[david])).rows[0].n,1)
await db.query('select set_fleet_vehicle_driver_day($1,$2,null)',[today,van])
assert.equal((await db.query('select staff_user_id from fleet_dispatch_tracking where tracker_id=$1',[van])).rows[0].staff_user_id,null)
// Simulate leaving a date-specific override: removing today's snapshot restores defaults.
await db.query('delete from fleet_vehicle_driver_days where work_date=$1',[today])
await db.query('select apply_fleet_vehicle_driver_day()')
assert.equal((await db.query('select staff_user_id from fleet_dispatch_tracking where tracker_id=$1',[van])).rows[0].staff_user_id,david)
const afterRestore=JSON.stringify(await live())
await db.query("select set_fleet_vehicle_driver_day($1::date-1,$2,$3)",[today,truck,charles])
assert.equal(JSON.stringify(await live()),afterRestore,'past plans do not rewrite live assignments')
assert.equal((await db.query('select staff_user_id from fleet_job_trips limit 1')).rows[0].staff_user_id,david)
// An inactive saved/default driver cannot break cellular uploads or other drivers.
await db.query('update staff_users set is_active=false where id=$1',[david])
await db.query("insert into fleet_tracker_points(tracker_id,recorded_at,latitude,longitude,speed_mps,seq) values($1,now()+interval '2 seconds',39.02,-104.8,8,2)",[van])
assert.equal((await db.query('select staff_user_id from fleet_dispatch_tracking where tracker_id=$1',[van])).rows[0].staff_user_id,null)
await db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[today,truck,charles])
await db.query('select log_assigned_vehicle_meter($1,1503,$2,$2,$3)',[machine,charles,truck])
await db.exec('set role authenticated')
await assert.rejects(db.query('select set_fleet_vehicle_driver_day($1,$2,$3)',[today,truck,charles]),e=>e.code==='42501')
await assert.rejects(db.query('select * from fleet_vehicle_driver_days'),e=>e.code==='42501')
await db.exec('reset role'); await db.close()
console.log('PASS: driver moves, unique active vehicle, base reuse, no-op saves, historical operator, validation and private access')
