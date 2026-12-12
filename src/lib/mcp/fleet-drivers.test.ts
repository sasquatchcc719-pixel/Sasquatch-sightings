// @vitest-environment node
import { expect, it, vi } from 'vitest'
import {
  readFleetVehicleDrivers,
  prepareVehicleDriver,
  executeVehicleDriver,
} from './fleet-drivers'
import {
  previewVehicleDriver,
  executePreparedAction,
} from './business-operations'

const van = '00000000-0000-4000-8000-000000000001'
const truck = '00000000-0000-4000-8000-000000000002'
const david = '00000000-0000-4000-8000-000000000003'
const owner = '00000000-0000-4000-8000-000000000004'
const charles = '00000000-0000-4000-8000-000000000005'
const actor = {
  subject: owner,
  label: 'Owner',
  scopes: ['business:read', 'business:write'],
}

function fixture() {
  let action: any = null
  const selections: string[] = []
  const assignments = [
    {
      tracker_id: van,
      staff_user_id: david,
      enabled_at: '2026-12-11T15:00:00Z',
    },
    {
      tracker_id: truck,
      staff_user_id: null,
      enabled_at: '2026-12-11T15:00:00Z',
    },
  ]
  const rows: Record<string, any[]> = {
    fleet_trackers: [
      { id: van, name: 'Van', enabled: true },
      { id: truck, name: 'Box Truck', enabled: true },
    ],
    staff_users: [
      {
        id: david,
        display_name: 'David',
        user_id: 'different-user',
        is_active: true,
      },
      {
        id: charles,
        display_name: 'Owner technician',
        user_id: owner,
        is_active: true,
      },
    ],
    fleet_dispatch_tracking: assignments,
  }
  const rpc = vi
    .fn()
    .mockImplementation(async (name: string) =>
      name === 'read_fleet_vehicle_driver_plan'
        ? { data: assignments, error: null }
        : { error: null },
    )
  const db = {
    rpc,
    from(table: string) {
      const filters: Record<string, unknown> = {}
      let operation = '',
        values: any = null,
        expired = false
      const run = () => {
        if (table === 'mcp_action_previews') {
          if (operation === 'insert')
            action = { ...values, id: 'preview', status: 'pending' }
          else if (
            operation === 'update' &&
            action &&
            !expired &&
            Object.entries(filters).every(([k, v]) => action[k] === v)
          )
            Object.assign(action, values)
          const found =
            action &&
            !expired &&
            Object.entries(filters).every(([k, v]) => action[k] === v)
          // A claim filters the old status but returns the row it just updated.
          return {
            data:
              operation === 'update' && action && values?.status === 'executing'
                ? { id: action.id }
                : found
                  ? action
                  : null,
            error: null,
          }
        }
        return {
          data: (rows[table] ?? []).filter((r) =>
            Object.entries(filters).every(([k, v]) => r[k] === v),
          ),
          error: null,
        }
      }
      const q: any = {
        select(s: string) {
          selections.push(s)
          return q
        },
        eq(k: string, v: unknown) {
          filters[k] = v
          return q
        },
        lt() {
          expired = true
          return q
        },
        order() {
          return Promise.resolve(run())
        },
        update(v: any) {
          operation = 'update'
          values = v
          return q
        },
        insert(v: any) {
          operation = 'insert'
          values = v
          return q
        },
        maybeSingle() {
          return Promise.resolve(run())
        },
        single() {
          return Promise.resolve(run())
        },
        then(resolve: any, reject: any) {
          return Promise.resolve(run()).then(resolve, reject)
        },
      }
      return q
    },
  }
  return {
    db: db as any,
    rpc,
    selections,
    assignments,
    get action() {
      return action
    },
  }
}

it('reads assignments without credentials and resolves me from owner identity', async () => {
  const f = fixture()
  const read = await readFleetVehicleDrivers(f.db, owner)
  expect(read.current_user_staff_id).toBe(charles)
  expect(read.vehicles.find((v) => v.id === van)?.driver_name).toBe('David')
  expect(read.technicians[1]).toEqual({ id: charles, name: 'Owner technician' })
  expect(f.selections.join(',')).not.toMatch(/latitude|longitude|token|\*/)
  const prepared = await prepareVehicleDriver(f.db, owner, {
    vehicle_id: van,
    technician_id: 'me',
  })
  expect(prepared.payload.staff_user_id).toBe(charles)
  expect(prepared.preview).toMatchObject({
    before: 'David',
    after: 'Owner technician',
  })
})

it('previews the displaced vehicle and allows not in use without inventing a technician', async () => {
  const f = fixture()
  expect(
    (
      await prepareVehicleDriver(f.db, owner, {
        vehicle_id: truck,
        technician_id: david,
      })
    ).preview.other_vehicles_becoming_unassigned,
  ).toEqual(['Van'])
  expect(
    (
      await prepareVehicleDriver(f.db, owner, {
        vehicle_id: van,
        technician_id: null,
      })
    ).preview.after,
  ).toBe('Not in use')
  await expect(
    prepareVehicleDriver(f.db, 'unknown-owner', {
      vehicle_id: van,
      technician_id: 'me',
    }),
  ).rejects.toThrow('active vehicle and technician')
  await expect(
    prepareVehicleDriver(f.db, owner, {
      vehicle_id: van,
      technician_id: 'missing',
    }),
  ).rejects.toThrow('active vehicle and technician')
})

it('requires write scope, binds the preview to its owner and executes once with a stale-state guard', async () => {
  const f = fixture()
  const input = {
    vehicle_id: van,
    technician_id: 'me',
    idempotency_key: 'vehicle-choice',
  }
  await expect(
    previewVehicleDriver(input, { ...actor, scopes: ['business:read'] }, f.db),
  ).rejects.toThrow('business:write')
  await previewVehicleDriver(input, actor, f.db)
  const command = {
    confirmation_id: 'preview',
    confirmed: true as const,
    expected_action_type: 'fleet.driver' as const,
  }
  await expect(
    executePreparedAction(command, { ...actor, subject: 'other-owner' }, f.db),
  ).rejects.toThrow('not found')
  await expect(
    executePreparedAction(
      command,
      { ...actor, scopes: ['business:read'] },
      f.db,
    ),
  ).rejects.toThrow('business:write')
  const result = await executePreparedAction(command, actor, f.db)
  expect(result.driver).toBe('Owner technician')
  expect(f.rpc).toHaveBeenCalledWith(
    'set_fleet_vehicle_driver_day',
    expect.objectContaining({
      p_tracker_id: van,
      p_staff_user_id: charles,
      p_expected_assignments: f.assignments,
    }),
  )
  expect(await executePreparedAction(command, actor, f.db)).toEqual(result)
  expect(
    f.rpc.mock.calls.filter(
      ([name]) => name === 'set_fleet_vehicle_driver_day',
    ),
  ).toHaveLength(1)
})

it('rejects expired previews and changed assignments rather than reporting success', async () => {
  const f = fixture()
  await previewVehicleDriver(
    { vehicle_id: van, technician_id: null, idempotency_key: 'park-vehicle' },
    actor,
    f.db,
  )
  f.action.expires_at = '2000-01-01T00:00:00Z'
  await expect(
    executePreparedAction(
      { confirmation_id: 'preview', confirmed: true },
      actor,
      f.db,
    ),
  ).rejects.toThrow('expired')
  expect(
    f.rpc.mock.calls.filter(
      ([name]) => name === 'set_fleet_vehicle_driver_day',
    ),
  ).toHaveLength(0)
  f.rpc.mockResolvedValue({ error: { code: '40001' } })
  await expect(
    executeVehicleDriver(
      {
        tracker_id: van,
        staff_user_id: null,
        expected_assignments: f.assignments,
      },
      f.db,
    ),
  ).rejects.toThrow('assignments changed')
})

it('requires an existing saved base before previewing a first assignment', async () => {
  const f = fixture()
  f.assignments.splice(1, 1)
  await expect(
    prepareVehicleDriver(f.db, owner, {
      vehicle_id: truck,
      technician_id: david,
    }),
  ).rejects.toThrow('saved base')
  const prepared = await prepareVehicleDriver(f.db, owner, {
    vehicle_id: truck,
    technician_id: david,
    base_vehicle_id: van,
  })
  expect(prepared.payload.base_tracker_id).toBe(van)
})

it('binds Harry’s preview and execution to the requested calendar date', async () => {
  const f = fixture()
  const prepared = await prepareVehicleDriver(f.db, owner, {
    date: '2027-03-15',
    vehicle_id: truck,
    technician_id: david,
  })
  expect(prepared.preview.date).toBe('2027-03-15')
  await executeVehicleDriver(prepared.payload, f.db)
  expect(f.rpc).toHaveBeenCalledWith(
    'set_fleet_vehicle_driver_day',
    expect.objectContaining({ p_date: '2027-03-15' }),
  )
})
