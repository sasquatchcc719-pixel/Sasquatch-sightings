// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createSasquatchMcpServer } from './server'

const mock = vi.hoisted(() => ({
  db: {} as Record<string, unknown>,
  slots: vi.fn(),
}))
const sendEmail = vi.hoisted(() => vi.fn())
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendEmail }
  },
}))
vi.mock('@/lib/ops/pdf/generate', () => ({
  generateInvoicePDF: async () => Buffer.from('%PDF-fixture'),
}))
vi.mock('@/supabase/server', () => ({ createAdminClient: () => mock.db }))
vi.mock('@/lib/ops/staff-availability', async (original) => ({
  ...(await original<typeof import('@/lib/ops/staff-availability')>()),
  getAllStaffSlots: mock.slots,
}))

const owner = '10000000-0000-4000-8000-000000000001'
const staff = '20000000-0000-4000-8000-000000000001'
const originalId = '30000000-0000-4000-8000-000000000001'
const caseId = '40000000-0000-4000-8000-000000000001'
const returnId = '50000000-0000-4000-8000-000000000001'
const invoiceId = '60000000-0000-4000-8000-000000000001'
const date = '2099-09-15'
const timestamp = '2026-01-01T16:00:00Z'

const connections: Array<{ close(): Promise<void> }> = []
async function connect(
  scopes = [
    'business:read',
    'business:write',
    'finance:write',
    'customer:contact',
  ],
) {
  const server = createSasquatchMcpServer()
  const client = new Client({ name: 'workflow-audit', version: '1.0.0' })
  const [peer, transport] = InMemoryTransport.createLinkedPair()
  const send = peer.send.bind(peer)
  peer.send = (message, options) =>
    send(message, {
      ...options,
      authInfo: {
        token: 'local-fixture',
        clientId: 'fixture',
        scopes,
        extra: { subject: owner },
      },
    })
  await server.connect(transport)
  await client.connect(peer)
  connections.push(client, server)
  return client
}
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const connection of connections.splice(0)) await connection.close()
})

type Row = Record<string, any>
const original: Row = {
  id: originalId,
  kind: 'service',
  status: 'completed',
  customer_id: 'customer',
  service_address_id: 'address',
  updated_at: timestamp,
  quoted_total: 245,
  ops_customers: { full_name: 'Fixture Customer', phone: '+17195550123' },
}
const priorReturn: Row = {
  ...original,
  id: returnId,
  status: 'booked',
  quoted_total: 0,
  appointment_date: date,
  start_time: '10:00:00',
  end_time: '11:30:00',
  ops_appointment_line_items: [{ name_snapshot: 'Warranty Return' }],
}
let tables: Record<string, Row[]>
let saved: ReturnType<typeof vi.fn>

function tableQuery(rows: Row[]) {
  let filters: Array<(row: Row) => boolean> = []
  let mutation: ((matches: Row[]) => Row[]) | undefined
  const matching = () =>
    rows.filter((row) => filters.every((test) => test(row)))
  const run = () => {
    const matches = matching()
    return mutation ? mutation(matches) : matches
  }
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters.push((row) => row[key] === value)
      return query
    },
    lt: () => query,
    not: () => query,
    neq: () => query,
    order: () => query,
    upsert: (value: Row) => {
      mutation = () => {
        if (rows.some((row) => row.id === value.id)) return []
        const row = { status: 'sending', ...value }
        rows.push(row)
        return [row]
      }
      return query
    },
    limit: () => query,
    or: (clauses: string) => {
      filters.push((row) =>
        clauses.split(',').some((clause) => {
          const [key, , value] = clause.split('.')
          return row[key] === value
        }),
      )
      return query
    },
    update: (value: Row) => {
      mutation = (matches) => matches.map((row) => Object.assign(row, value))
      return query
    },
    insert: (value: Row) => {
      mutation = () => {
        const row = { id: randomUUID(), status: 'pending', ...value }
        rows.push(row)
        return [row]
      }
      return query
    },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0], error: null }),
    then: (resolve: (value: unknown) => void) =>
      resolve({ data: run(), error: null }),
  }
  return query
}

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 'fixture-only')
  sendEmail
    .mockReset()
    .mockResolvedValue({ data: { id: 'fixture-provider-id' }, error: null })
  tables = {
    ops_appointments: [structuredClone(original), structuredClone(priorReturn)],
    ops_service_concerns: [
      {
        id: caseId,
        customer_id: 'customer',
        appointment_id: originalId,
        status: 'approved_return',
      },
    ],
    mcp_action_previews: [],
    mcp_action_audit: [],
    ops_invoices: [
      {
        id: invoiceId,
        invoice_number: 42,
        status: 'paid',
        payment_status: 'paid',
        total: 245,
        subtotal: 245,
        ops_appointments: {
          id: originalId,
          appointment_date: '2026-01-01',
          ops_customers: {
            full_name: 'Fixture customer',
            email: 'fixture@example.test',
            phone: '+17195550123',
          },
          ops_service_addresses: {
            street_1: '123 Fixture St',
            city: 'Monument',
            state: 'CO',
            zip_code: '80132',
          },
        },
        ops_invoice_line_items: [
          {
            description: 'Fixture paid work',
            quantity: 1,
            unit_price: 245,
            line_total: 245,
          },
        ],
      },
    ],
    ops_paid_receipt_deliveries: [],
  }
  saved = vi.fn(async ({ p_plan }: { p_plan: Row }) => ({
    data: {
      appointment: {
        id: p_plan.return_appointment_id || returnId,
        ...p_plan,
        quoted_total: 0,
      },
      invoice: { id: invoiceId, total: 0, payment_status: 'waived' },
      linked: !!p_plan.return_appointment_id,
    },
    error: null,
  }))
  mock.db = {
    from: (table: string) => tableQuery((tables[table] ??= [])),
    rpc: async (name: string, args: Row) => {
      if (name === 'save_warranty_return') return saved(args)
      if (name === 'phone_booking_calendar_version')
        return { data: 'calendar-v1', error: null }
      if (name === 'is_phone_blacklisted') return { data: false, error: null }
      throw Error('Unexpected fixture RPC ' + name)
    },
  }
  mock.slots.mockReset().mockResolvedValue([
    {
      staffUserId: staff,
      staffName: 'Fixture Tech',
      slots: [{ start_time: '10:00:00', end_time: '11:30:00' }],
    },
  ])
})
const warranty = {
  original_appointment_id: originalId,
  appointment_date: date,
  start_time: '10:00',
  duration_minutes: 90,
  assigned_staff_user_id: staff,
  idempotency_key: 'fixture-warranty-1',
}
const call = (client: Client, name: string, args: Row) =>
  client.callTool({ name, arguments: args })
function result(value: Awaited<ReturnType<typeof call>>) {
  expect(value.isError, JSON.stringify(value.content)).not.toBe(true)
  return value.structuredContent as Row
}

describe('warranty return through the MCP protocol', () => {
  it('previews the whole visit, confirms silently, and replays the receipt', async () => {
    const client = await connect()
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain(
      'execute_warranty_return',
    )
    const preview = result(
      await call(client, 'preview_warranty_return', warranty),
    )
    expect(preview.preview).toMatchObject({
      total: 0,
      service_concern_id: caseId,
      customer_notification: false,
      photo_request: false,
      appointment: { end_time: '11:30:00' },
    })
    expect(mock.slots).toHaveBeenCalledWith(
      expect.objectContaining({ requiredMinutes: 90 }),
    )
    expect(saved).not.toHaveBeenCalled()
    const confirm = {
      confirmation_id: preview.confirmation_id,
      confirmed: true,
    }
    const first = result(await call(client, 'execute_warranty_return', confirm))
    expect(first.result.invoice).toMatchObject({
      total: 0,
      payment_status: 'waived',
    })
    expect(
      result(await call(client, 'execute_warranty_return', confirm)),
    ).toEqual(first)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(tables.ops_appointments[0]).toEqual(original)
  })

  it('refuses a newly occupied slot and can link an already booked return', async () => {
    const client = await connect()
    const preview = result(
      await call(client, 'preview_warranty_return', warranty),
    )
    mock.slots.mockResolvedValueOnce([])
    expect(
      (
        await call(client, 'execute_warranty_return', {
          confirmation_id: preview.confirmation_id,
          confirmed: true,
        })
      ).isError,
    ).toBe(true)
    expect(saved).not.toHaveBeenCalled()
    const link = result(
      await call(client, 'preview_warranty_return', {
        original_appointment_id: originalId,
        return_appointment_id: returnId,
        idempotency_key: 'fixture-warranty-link',
      }),
    )
    expect(link.preview.creates_appointment).toBe(false)
    const linked = result(
      await call(client, 'execute_warranty_return', {
        confirmation_id: link.confirmation_id,
        confirmed: true,
      }),
    )
    expect(linked.result).toMatchObject({
      linked: true,
      appointment: { id: returnId },
    })
  })

  it('requires the current finance scope to create the zero-dollar invoice', async () => {
    const client = await connect(['business:read', 'business:write'])
    expect(
      (await call(client, 'preview_warranty_return', warranty)).isError,
    ).toBe(true)
    expect(tables.mcp_action_previews).toEqual([])
  })
})

describe('paid receipt through the MCP protocol', () => {
  const request = {
    invoice_id: invoiceId,
    idempotency_key: 'fixture-paid-receipt',
  }
  it('shows the exact receipt and replays the same provider request on a timeout', async () => {
    const client = await connect()
    const invoiceBefore = structuredClone(tables.ops_invoices)
    const preview = result(await call(client, 'preview_paid_receipt', request))
    expect(preview.preview).toMatchObject({
      recipient: 'fixture@example.test',
      receipt: { total_paid: 245 },
      html: expect.stringContaining('Fixture paid work'),
    })
    expect(preview.preview.html).not.toContain('Pay with Venmo')
    expect(sendEmail).not.toHaveBeenCalled()
    sendEmail.mockRejectedValueOnce(new Error('fixture transport timeout'))
    const confirm = {
      confirmation_id: preview.confirmation_id,
      confirmed: true,
    }
    const delivered = result(
      await call(client, 'execute_paid_receipt', confirm),
    )
    expect(delivered.result).toMatchObject({
      status: 'sent',
      provider_id: 'fixture-provider-id',
    })
    expect(result(await call(client, 'execute_paid_receipt', confirm))).toEqual(
      delivered,
    )
    expect(sendEmail).toHaveBeenCalledTimes(2)
    expect(sendEmail.mock.calls[0]).toEqual(sendEmail.mock.calls[1])
    expect(sendEmail.mock.calls[0][0].html).toBe(preview.preview.html)
    expect(tables.ops_invoices).toEqual(invoiceBefore)
  })

  it('rejects unpaid, stale recipient, and missing contact permission before touching email', async () => {
    const client = await connect()
    const denied = await connect(['business:read'])
    expect((await call(denied, 'preview_paid_receipt', request)).isError).toBe(
      true,
    )
    const invoice = tables.ops_invoices[0]
    invoice.payment_status = 'unpaid'
    expect((await call(client, 'preview_paid_receipt', request)).isError).toBe(
      true,
    )
    invoice.payment_status = 'paid'
    const preview = result(await call(client, 'preview_paid_receipt', request))
    invoice.ops_appointments.ops_customers.email = 'changed@example.test'
    expect(
      (
        await call(client, 'execute_paid_receipt', {
          confirmation_id: preview.confirmation_id,
          confirmed: true,
        })
      ).isError,
    ).toBe(true)
    expect(sendEmail).not.toHaveBeenCalled()
  })
})

describe('lead source correction through the MCP protocol', () => {
  const request = {
    appointment_id: originalId,
    lead_source_key: 'nextdoor',
    lead_source_detail: 'Monument neighborhood',
    idempotency_key: 'fixture-lead-source',
  }

  it('writes attribution only and reads back the schedule, services and price', async () => {
    const client = await connect(['business:read', 'business:write'])
    const appointment = tables.ops_appointments[0]
    Object.assign(appointment, {
      lead_source: 'Google Search / Maps',
      lead_source_key: 'google_search',
      lead_source_detail: null,
      original_lead_source: 'Legacy intake',
      appointment_date: date,
      start_time: '09:00:00',
      end_time: '11:00:00',
      assigned_staff_user_id: staff,
      payment_status: 'paid',
      ops_appointment_line_items: [
        { id: 'carpet', name_snapshot: 'Carpet Cleaning', line_total: 245 },
      ],
    })
    const before = structuredClone(appointment)
    const preview = result(
      await call(client, 'preview_appointment_lead_source', request),
    )
    expect(preview.preview).toMatchObject({
      before: { lead_source_key: 'google_search' },
      after: {
        lead_source_key: 'nextdoor',
        lead_source_detail: 'Monument neighborhood',
      },
      customer_notification: false,
    })
    expect(appointment).toEqual(before)
    const saved = result(
      await call(client, 'execute_appointment_lead_source', {
        confirmation_id: preview.confirmation_id,
        confirmed: true,
      }),
    )
    expect(saved.result.appointment).toEqual({
      ...before,
      ...preview.preview.after,
      updated_at: expect.any(String),
    })
    expect(appointment).toEqual(saved.result.appointment)
    expect(saved.result.customer_notification_sent).toBe(false)
    expect(tables.ops_paid_receipt_deliveries).toEqual([])
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('rejects extra schedule fields at the schema and refuses a stale confirmation', async () => {
    const client = await connect()
    expect(
      (
        await call(client, 'preview_appointment_lead_source', {
          ...request,
          start_time: '10:00',
        })
      ).isError,
    ).toBe(true)
    const preview = result(
      await call(client, 'preview_appointment_lead_source', request),
    )
    tables.ops_appointments[0].updated_at = '2026-01-02T16:00:00Z'
    expect(
      (
        await call(client, 'execute_appointment_lead_source', {
          confirmation_id: preview.confirmation_id,
          confirmed: true,
        })
      ).isError,
    ).toBe(true)
    expect(tables.ops_appointments[0].lead_source_key).toBeUndefined()
  })
})
