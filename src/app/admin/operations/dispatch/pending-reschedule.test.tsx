import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { NextRequest } from 'next/server'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest'
import { POST as mcp } from '@/app/mcp/route'
import { GET as dispatch } from '@/app/api/admin/fleet/daily-map/route'
import { GET as appointmentDetail } from '@/app/api/v1/appointments/[id]/route'
import DispatchPage from './page'

const fixture = vi.hoisted(() => ({
  write: true,
  role: 'dispatcher',
  db: {},
  migrated: true,
}))
vi.mock('@/supabase/server', () => ({ createAdminClient: () => fixture.db }))
vi.mock('@/lib/mcp/auth', async (original) => ({
  ...(await original<typeof import('@/lib/mcp/auth')>()),
  authorizeMcpBearer: async (header: string) => {
    if (header !== 'Bearer synthetic-token') throw new Error('Fixture only')
    return {
      token: 'synthetic-token',
      clientId: 'synthetic-harry',
      scopes: fixture.write
        ? ['business:read', 'business:write']
        : ['business:read'],
      extra: { subject: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
    }
  },
}))
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  getUserWithRole: async () => ({ role: fixture.role }),
  requireAnyRole: async (roles: string[]) => {
    if (!roles.includes(fixture.role)) throw new Error('Unauthorized')
  },
}))
vi.mock('next/dynamic', () => ({ default: () => () => <div>Fixture map</div> }))
vi.mock('@/components/admin/fleet-driver-assignments', () => ({
  default: () => null,
}))

const db = new PGlite()
const job = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const staff = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const blocker = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
let wednesday: string
let thursday: string
let expiration: string
let insertRace = false
let queryClient: QueryClient

async function migration(name: string) {
  return readFile(`supabase/migrations/${name}.sql`, 'utf8')
}

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create table conversations(id uuid primary key);
    insert into auth.users values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    create table ops_appointments(
      id uuid primary key, kind text default 'service', appointment_date date,
      start_time time, end_time time, status text, assigned_staff_user_id uuid,
      parked_at timestamptz, is_subcontracted boolean default false,
      updated_at timestamptz default now(), quoted_total numeric, internal_notes text default null,
      visit_type text default null, payment_status text default 'unpaid');
    create table ops_appointment_line_items(appointment_id uuid, id uuid default gen_random_uuid(),
      name_snapshot text, quantity numeric, unit_price numeric, duration_minutes int,
      line_total numeric, service_catalog_item_id uuid, notes text);
    create table staff_users(id uuid primary key, user_id uuid, display_name text,
      default_open boolean, scheduling_priority int, is_active boolean, show_on_calendar boolean);
    create table staff_daily_availability(date date, staff_user_id uuid, is_open boolean);
    create table availability_templates(id int, staff_user_id uuid, day_of_week int,
      start_time time, end_time time, slot_interval_minutes int, is_active boolean);
    create table availability_overrides(id int, staff_user_id uuid, override_date date,
      start_time time, end_time time, is_available boolean);
    create table ops_calendar_events(id int, event_kind text, start_date date, end_date date,
      start_time time, end_time time, is_all_day boolean, assigned_staff_user_id uuid);
    create table ops_customers(id uuid, full_name text, business_name text, email text,
      phone text, updated_at timestamptz);
    create table ops_service_addresses(id uuid, customer_id uuid, street_1 text, street_2 text,
      city text, state text, zip_code text, updated_at timestamptz);
    create table blacklist(phone text);
    insert into staff_users values ('${staff}', null, 'Synthetic Tech', true, 1, true, true);
    insert into availability_templates values (1, null, 4, '09:00', '17:00', 30, true);
  `)
  const controls = await migration('20261013023000_add_mcp_operation_controls')
  const context = await migration('20261028213926_outreach_measuring_bridge')
  await db.exec(controls.slice(0, controls.indexOf('-- Convert an estimate')))
  await db.exec(
    context.slice(
      context.indexOf('create function public.outreach_measurement_phone'),
      context.indexOf('create function public.confirm_outreach_measurement'),
    ),
  )
  await db.exec(await migration('20261122181049_phone_booking_calendar_lock'))
  await db.exec(await migration('20261215193000_add_pending_reschedule'))
  const dates = await db.query<{
    wednesday: string
    thursday: string
    expiration: string
  }>(`
    select (date_trunc('week', current_date) + interval '9 days')::date::text wednesday,
           (date_trunc('week', current_date) + interval '10 days')::date::text thursday,
           to_char(date_trunc('week', current_date) + interval '9 days 18 hours',
             'YYYY-MM-DD"T"HH24:MI:SS"Z"') expiration
  `)
  ;({ wednesday, thursday, expiration } = dates.rows[0])

  fixture.db = {
    from(table: string) {
      let selection: string
      const filters: string[] = []
      const args: unknown[] = []
      function compare(column: string, op: string, value: unknown) {
        args.push(value)
        filters.push(`${column} ${op} $${args.length}`)
        return query
      }
      async function rows() {
        if (
          table === 'ops_appointments' &&
          !fixture.migrated &&
          selection.includes('pending_reschedule')
        ) {
          return {
            data: [],
            error: {
              code: '42703',
              message: 'column pending_reschedule does not exist',
            },
          }
        }
        if (table === 'fleet_dispatch_tracking')
          return { data: [], error: null }
        const result = await db.query<Record<string, unknown>>(
          `select * from ${table} ${filters.length ? 'where ' + filters.join(' and ') : ''}`,
          args,
        )
        const data = await Promise.all(
          result.rows.map(async (row) => {
            if (table !== 'ops_appointments') return row
            const lines = await db.query(
              'select * from ops_appointment_line_items where appointment_id=$1',
              [row.id],
            )
            return {
              ...row,
              appointment_date: (row.appointment_date as Date)
                .toISOString()
                .slice(0, 10),
              pending_reschedule:
                fixture.migrated &&
                (selection.trimStart().startsWith('*') ||
                  selection.includes('pending_reschedule'))
                  ? row.pending_reschedule
                  : undefined,
              ops_customers: { full_name: 'Synthetic Customer' },
              services: lines.rows,
            }
          }),
        )
        return { data, error: null }
      }
      const query = {
        select: (columns: string) => {
          selection = columns
          return query
        },
        eq: (column: string, value: unknown) =>
          compare(column.split('.').at(-1)!, '=', value),
        neq: (column: string, value: unknown) => compare(column, '<>', value),
        is: (column: string, value: unknown) =>
          compare(column, 'is not distinct from', value),
        order: () => query,
        insert: async () => {
          if (table !== 'api_v1_request_logs')
            throw new Error(`Unexpected write to ${table}`)
          return { error: null }
        },
        async maybeSingle() {
          const { data } = await rows()
          return { data: data[0] ?? null, error: null }
        },
        then: (result: Parameters<ReturnType<typeof rows>['then']>[0]) =>
          rows().then(result),
      }
      return query
    },
    async rpc(name: string, args: Record<string, unknown>) {
      try {
        if (name === 'consume_api_v1_token')
          return { data: { allowed: true }, error: null }
        if (name === 'read_fleet_vehicle_driver_plan')
          return { data: [], error: null }
        if (name === 'preview_outreach_measurement_context') {
          const result = await db.query<{ data: unknown }>(
            'select preview_outreach_measurement_context($1,$2) data',
            [args.p_date, args.p_identity],
          )
          return { data: result.rows[0]?.data ?? null, error: null }
        }
        if (name !== 'mcp_manage_pending_reschedule')
          throw new Error(`Unexpected RPC ${name}`)
        if (!fixture.migrated)
          return {
            data: null,
            error: { code: 'PGRST202', message: 'Function does not exist' },
          }
        if (insertRace && args.p_calendar_version) {
          insertRace = false
          await fillLastHalfHour()
        }
        const result = await db.query<{ data: unknown }>(
          'select mcp_manage_pending_reschedule($1,$2,$3,$4,$5) data',
          [
            args.p_actor_id,
            args.p_request_id,
            args.p_payload_hash,
            args.p_command,
            args.p_calendar_version,
          ],
        )
        return { data: result.rows[0]?.data ?? null, error: null }
      } catch (error) {
        return { data: null, error }
      }
    },
  }
}, 20_000)

beforeEach(async () => {
  fixture.write = true
  fixture.role = 'dispatcher'
  fixture.migrated = true
  insertRace = false
  await db.exec(
    'truncate ops_appointment_line_items, ops_appointments, mcp_action_previews, mcp_action_audit',
  )
  await db.query(
    `insert into ops_appointments(id, appointment_date, start_time, end_time, status,
    assigned_staff_user_id, quoted_total) values($1,$2,'09:00','11:00','booked',$3,239)`,
    [job, wednesday, staff],
  )
  await db.query(
    `insert into ops_appointment_line_items(appointment_id,name_snapshot,quantity,unit_price,duration_minutes,line_total)
    values($1,'Synthetic carpet cleaning',1,239,120,239)`,
    [job],
  )
  vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input), 'https://sightings.example')
    if (url.pathname === '/api/admin/fleet/daily-map')
      return dispatch(new NextRequest(url))
    if (url.pathname === '/api/admin/fleet/trackers')
      return Response.json({ trackers: [] })
    if (url.pathname === `/api/v1/appointments/${job}`) {
      return appointmentDetail(
        new NextRequest(url, { headers: init?.headers }),
        { params: Promise.resolve({ id: job }) },
      )
    }
    throw new Error(`Unexpected network call ${url.pathname}`)
  })
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  queryClient?.clear()
  vi.unstubAllGlobals()
})
afterAll(() => db.close())

async function tool(name: string, args: Record<string, unknown>) {
  const response = await mcp(
    new NextRequest('https://sightings.example/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer synthetic-token',
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'MCP-Method': 'tools/call',
        'MCP-Name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name,
          arguments: args,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': {
              name: 'synthetic-harry',
              version: '1',
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
  )
  expect(response.status).toBe(200)
  return (await response.json()).result
}

const command = (action: string, expected_version: string | null = null) => ({
  action,
  appointment_id: job,
  request_id: randomUUID(),
  expected_version,
  evidence: { channel: 'sms', reference: `fixture-${action}` },
})
const offer = () => ({
  appointment_date: thursday,
  start_time: '13:00',
  end_time: '15:00',
  staff_user_id: staff,
  expires_at: expiration,
})
const manage = (args: Record<string, unknown>) =>
  tool('manage_pending_reschedule', args)
async function detail() {
  const reply = await tool('get_appointment', { id: job })
  expect(reply.isError, JSON.stringify(reply)).toBeFalsy()
  return reply.structuredContent.data
}

async function recordOffer() {
  const reply = await manage({ ...command('record_offer'), offer: offer() })
  expect(reply.isError).toBeFalsy()
  return reply.structuredContent.result.pending_reschedule.version as string
}

async function showDispatch(day: string) {
  render(
    <QueryClientProvider client={queryClient}>
      {await DispatchPage()}
    </QueryClientProvider>,
  )
  fireEvent.change(screen.getByLabelText('Dispatch date'), {
    target: { value: day },
  })
  return within(
    await screen.findByRole('region', { name: 'Jobs for selected day' }),
  )
}

async function fillLastHalfHour() {
  await db.query(
    `insert into ops_appointments(id, appointment_date, start_time, end_time, status,
    assigned_staff_user_id) values($1,$2,'14:30','15:30','booked',$3)`,
    [blocker, thursday, staff],
  )
}

it('records the request and offer on the original date and displays the actual dispatch card warning', async () => {
  const original = await detail()
  const request = command('record_request')
  const reply = await manage(request)
  const saved = reply.structuredContent.result.pending_reschedule
  expect(saved.offer).toBeNull()
  expect((await manage(request)).structuredContent).toEqual(
    reply.structuredContent,
  )
  const offered = await manage({
    ...command('record_offer', saved.version),
    offer: offer(),
  })
  expect(
    offered.structuredContent.result.pending_reschedule.offer,
  ).toMatchObject(offer())
  expect(await detail()).toMatchObject({
    time_window: original.time_window,
    services: original.services,
    status: 'scheduled',
    price: 239,
  })
  const fallbackMove = await tool('preview_appointment_update', {
    appointment_id: job,
    appointment_date: thursday,
    start_time: '13:00',
    idempotency_key: 'synthetic-blocked-fallback',
  })
  expect(JSON.stringify(fallbackMove)).toContain(
    'Confirm the exact pending offer',
  )
  const tentativeDay = await dispatch(
    new NextRequest(
      `https://sightings.example/api/admin/fleet/daily-map?date=${thursday}`,
    ),
  )
  expect(await tentativeDay.json()).toMatchObject({ jobs: [] })
  const jobs = await showDispatch(wednesday)
  const card = await jobs.findByRole('link', { name: /Synthetic Customer/ })
  expect(within(card).getByText('Confirm before dispatch')).toBeVisible()
})

it('moves an explicitly accepted exact slot once and clears the warning while preserving booked terms', async () => {
  const version = await recordOffer()
  const original = await detail()
  const acceptance = {
    ...command('confirm_offer', version),
    offer: offer(),
    customer_accepted: true,
  }
  expect(
    (await manage({ ...acceptance, customer_accepted: false })).isError,
  ).toBe(true)
  expect(
    (
      await manage({
        ...acceptance,
        offer: { ...offer(), start_time: '12:00' },
      })
    ).isError,
  ).toBe(true)
  const [first, retry] = await Promise.all([
    manage(acceptance),
    manage(acceptance),
  ])
  expect(first.structuredContent).toEqual(retry.structuredContent)
  expect(first.structuredContent.result).toMatchObject({
    outcome: 'rescheduled',
    customer_notification_sent: false,
  })
  expect(await detail()).toMatchObject({
    time_window: {
      date: thursday,
      start_time: '13:00:00',
      end_time: '15:00:00',
    },
    status: 'scheduled',
    services: original.services,
    price: 239,
    pending_reschedule: null,
  })
  const jobs = await showDispatch(thursday)
  const card = await jobs.findByRole('link', { name: /Synthetic Customer/ })
  expect(within(card).queryByText('Confirm before dispatch')).toBeNull()
  const { rows } = await db.query(
    "select result->>'outcome' as result from mcp_action_audit order by created_at",
  )
  expect(rows).toEqual([{ result: 'recorded' }, { result: 'rescheduled' }])
})

it.each(['already filled', 'fills after the live check'])(
  'keeps the original warned when the offer %s',
  async (scenario) => {
    const version = await recordOffer()
    if (scenario === 'already filled') await fillLastHalfHour()
    else insertRace = true
    const acceptance = {
      ...command('confirm_offer', version),
      offer: offer(),
      customer_accepted: true,
    }
    const reply = await manage(acceptance)
    expect(reply.structuredContent.result).toMatchObject({
      outcome: 'slot_unavailable',
      appointment_date: wednesday,
      status: 'booked',
      pending_reschedule: { version },
      customer_notification_sent: false,
    })
    await db.query('delete from ops_appointments where id=$1', [blocker])
    expect((await manage(acceptance)).structuredContent).toEqual(
      reply.structuredContent,
    )
    const jobs = await showDispatch(wednesday)
    expect(await jobs.findByText('Confirm before dispatch')).toBeVisible()
  },
)

it('requires write scope and a current version, and retains the warning until explicit resolution', async () => {
  fixture.write = false
  expect(JSON.stringify(await manage(command('record_request')))).toContain(
    'business:write',
  )
  expect((await detail()).pending_reschedule).toBeNull()
  fixture.write = true
  const version = await recordOffer()
  expect((await manage(command('record_request'))).isError).toBe(true)
  const declined = await manage(command('decline_offer', version))
  const pending = declined.structuredContent.result.pending_reschedule
  expect(pending.offer.status).toBe('declined')
  const resolve = {
    ...command('resolve', pending.version),
    resolution: 'original_reconfirmed',
  }
  expect((await manage(resolve)).structuredContent.result.outcome).toBe(
    'resolved',
  )
  expect(
    (await manage({ ...resolve, resolution: 'handled_separately' })).isError,
  ).toBe(true)
  expect((await detail()).pending_reschedule).toBeNull()
  const signature = 'mcp_manage_pending_reschedule(uuid,uuid,text,jsonb,text)'
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const { rows } = await db.query(
      "select has_function_privilege($1,$2,'execute') allowed",
      [role, signature],
    )
    expect(rows).toEqual([{ allowed: role === 'service_role' }])
  }
})

it('shows an expired offer in readback and keeps the warning on the original booking', async () => {
  const version = await recordOffer()
  const expired = { ...offer(), expires_at: '2000-01-01T00:00:00Z' }
  await db.query(
    "update ops_appointments set pending_reschedule=jsonb_set(pending_reschedule,'{offer,expires_at}',to_jsonb($1::text)) where id=$2",
    [expired.expires_at, job],
  )
  expect((await detail()).pending_reschedule.offer.status).toBe('expired')
  const reply = await manage({
    ...command('confirm_offer', version),
    offer: expired,
    customer_accepted: true,
  })
  expect(JSON.stringify(reply)).toContain('The offer expired')
  const jobs = await showDispatch(wednesday)
  expect(await jobs.findByText('Confirm before dispatch')).toBeVisible()
})

it('keeps existing appointment reads and Live Dispatch available before the migration', async () => {
  fixture.migrated = false
  const booking = await detail()
  expect(booking).toMatchObject({
    pending_reschedule: null,
    time_window: { date: wednesday },
    status: 'scheduled',
  })
  const jobs = await showDispatch(wednesday)
  const card = await jobs.findByRole('link', { name: /Synthetic Customer/ })
  expect(within(card).queryByText('Confirm before dispatch')).toBeNull()
  expect(JSON.stringify(await manage(command('record_request')))).toContain(
    'Pending rescheduling is unavailable until its database migration is applied',
  )
})
