// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  send: vi.fn(),
  relay: vi.fn(),
  blacklisted: vi.fn(),
  claim: vi.fn(),
  optedOut: vi.fn(),
}))

vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ from: mocks.from }),
}))
vi.mock('twilio', () => ({
  default: () => ({ messages: { list: async () => [] } }),
}))
vi.mock('@/lib/twilio', () => ({ sendCustomerSMSWithResult: mocks.send }))
vi.mock('@/lib/blacklist', () => ({
  isBlacklisted: mocks.blacklisted,
  notifyBlockedAttempt: vi.fn(),
}))
vi.mock('@/lib/onesignal', () => ({ sendOneSignalNotification: vi.fn() }))
vi.mock('@/lib/ai/logging', () => ({ logChatMessage: vi.fn() }))
vi.mock('@/lib/ops/service-concerns', () => ({
  recordInboundServiceConcernActivity: vi.fn(),
}))
vi.mock('@/lib/telegram', () => ({
  sendLSALeadNotification: vi.fn(),
  sendTelegramNotification: vi.fn(),
}))
vi.mock('@/lib/telegram/relay', () => ({ forwardInboundToRelay: mocks.relay }))
vi.mock('@/lib/twilio/inbound-media', () => ({
  inboundMessageContent: (body: string) => body,
  parseTwilioInboundMedia: () => [],
  persistInboundMedia: vi.fn(),
}))
vi.mock('@/lib/twilio/active-job-tech-alert', () => ({
  notifyActiveJobTechOfInboundSms: vi.fn(),
}))
vi.mock('@/lib/ranger/telegram', () => ({
  buildApplicantReplyTelegramMessage: vi.fn(),
  sendRangerTelegramMessage: vi.fn(),
}))
vi.mock('@/lib/ops/tomorrow-fill', () => ({ recordTomorrowFillReply: vi.fn() }))
vi.mock('@/lib/ops/commercial-sms', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ops/commercial-sms')>()),
  recordCommercialSmsOptOut: mocks.optedOut,
}))
vi.mock('@/lib/twilio/inbound-auth', () => ({
  validateTwilioInboundRequest: () => true,
}))
vi.mock('@/lib/mcp/inbound-events', () => ({
  claimInboundMessage: mocks.claim,
  deliverInboundMessageNow: vi.fn(),
  markInboundMessageDuplicate: vi.fn(),
  markInboundMessageFailed: vi.fn(),
  markInboundMessagePersisted: vi.fn(),
}))
vi.mock('@/lib/twilio/inbound-conversation', () => ({
  adoptAdminOutboundConversation: () => null,
}))

type Row = Record<string, unknown>
const phone = '+17195550101'
const line = '+17195550102'
let tables: Record<string, Row[]>
let conflictOnInsert: boolean

function fakeQuery(table: string) {
  const rows = tables[table]
  if (!rows) throw new Error(`Unexpected table: ${table}`)
  const filters: ((row: Row) => boolean)[] = []
  let ordering = ''
  let limit = Infinity
  let update: Row | undefined
  let insert: Row | undefined
  const execute = (single: boolean) => {
    let matching = rows.filter((row) =>
      filters.every((matches) => matches(row)),
    )
    if (ordering) {
      matching.sort((a, b) =>
        String(b[ordering]).localeCompare(String(a[ordering])),
      )
    }
    matching = matching.slice(0, limit)
    if (update) matching.forEach((row) => Object.assign(row, update))
    if (insert) {
      if (table !== 'cleaning_reminders') throw new Error('Unexpected insert')
      if (conflictOnInsert) {
        rows.push({
          id: 'staff',
          appointment_id: 'job',
          interval_months: 12,
          status: 'pending',
          source: 'staff_invoice',
        })
        return { data: null, error: { code: '23505' } }
      }
      const reminder = { id: 'created-reminder', ...insert }
      rows.push(reminder)
      matching = [reminder]
    }
    return { data: single ? (matching[0] ?? null) : matching, error: null }
  }
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters.push((row) => row[key] === value)
      return query
    },
    in: (key: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[key]))
      return query
    },
    gte: (key: string, value: string) => {
      filters.push((row) => typeof row[key] === 'string' && row[key] >= value)
      return query
    },
    lte: (key: string, value: string) => {
      filters.push((row) => typeof row[key] === 'string' && row[key] <= value)
      return query
    },
    is: (key: string, value: null) => query.eq(key, value),
    order: (key: string) => {
      ordering = key
      return query
    },
    limit: (count: number) => {
      limit = count
      return query
    },
    update: (value: Row) => {
      update = value
      return query
    },
    insert: (value: Row) => {
      insert = value
      return query
    },
    maybeSingle: async () => execute(true),
    single: async () => execute(true),
    then: (resolve: (value: unknown) => void) => resolve(execute(false)),
  }
  return query
}

function inbound(body: string, sid = 'SM-test-1', optOutType = '') {
  return POST(
    new NextRequest('http://localhost/api/twilio/sms-incoming', {
      method: 'POST',
      body: new URLSearchParams({
        From: phone,
        To: line,
        MessageSid: sid,
        Body: body,
        OptOutType: optOutType,
      }),
    }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  conflictOnInsert = false
  tables = {
    cleaning_reminder_prompts: [
      {
        id: 'prompt',
        appointment_id: 'job',
        customer_id: 'test-customer',
        phone,
        status: 'sent',
        sent_at: new Date(Date.now() - 60_000).toISOString(),
        inbound_message_sid: null,
        response_text: null,
      },
    ],
    cleaning_reminders: [],
    conversations: [
      {
        id: 'conversation',
        phone_number: phone,
        source: 'inbound',
        status: 'active',
        messages: [],
        ops_customer_id: 'test-customer',
      },
    ],
    ops_appointments: [{ id: 'job', customer_id: 'test-customer' }],
    ops_invoices: [],
    ops_customers: [{ id: 'test-customer', phone, first_name: 'Test' }],
    ops_customer_media: [],
  }
  mocks.from.mockImplementation(fakeQuery)
  mocks.send.mockResolvedValue({ sid: 'SM-test-confirmation' })
  mocks.relay.mockResolvedValue({ forwarded: true })
  mocks.blacklisted.mockResolvedValue(false)
  const claimed = new Set<string>()
  mocks.claim.mockImplementation(async (_db, sid: string) => {
    if (claimed.has(sid)) return false
    claimed.add(sid)
    return true
  })
})

describe('cleaning reminder replies through the inbound SMS route', () => {
  it('saves a conversational reply and confirms once across retries', async () => {
    expect(
      (await inbound('Yes, could you remind me in six months?')).status,
    ).toBe(200)
    expect(
      (await inbound('Yes, could you remind me in six months?')).status,
    ).toBe(200)
    expect(tables.cleaning_reminders).toEqual([
      expect.objectContaining({
        interval_months: 6,
        status: 'pending',
        source: 'customer_sms',
      }),
    ])
    expect(tables.cleaning_reminder_prompts[0]).toMatchObject({
      status: 'accepted',
      selected_interval_months: 6,
    })
    expect(tables.ops_appointments).toHaveLength(1)
    expect(mocks.send).toHaveBeenCalledOnce()
    expect(mocks.send).toHaveBeenCalledWith(
      phone,
      expect.stringContaining('Nothing has been booked'),
      undefined,
      'cleaning_reminder_confirmation',
      line,
      { customerId: 'test-customer' },
    )
  })

  it('routes one scoped clarification, keeps forwarding replies and accepts a clear follow-up', async () => {
    expect((await inbound('Yes reminder in about 7 months')).status).toBe(200)
    await inbound('Yes reminder in about 7 months')
    await inbound('Maybe 6 or 12 months', 'SM-test-2')
    expect(tables.cleaning_reminders).toHaveLength(0)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.relay).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        message: expect.stringContaining(
          '3 months, 6 months, 1 year, or no reminder',
        ),
      }),
    )
    expect(mocks.relay).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        message: 'Maybe 6 or 12 months',
      }),
    )
    await inbound('A year would be great', 'SM-test-3')
    expect(tables.cleaning_reminders[0]?.interval_months).toBe(12)
    expect(mocks.send).toHaveBeenCalledTimes(1)
  })

  it('records a polite decline without creating a reminder', async () => {
    await inbound('No, thank you.')
    expect(tables.cleaning_reminder_prompts[0].status).toBe('declined')
    expect(tables.cleaning_reminders).toHaveLength(0)
    expect(mocks.send).toHaveBeenCalledOnce()
  })

  it('preserves opt-out handling with no confirmation or later prompt reply', async () => {
    await inbound('STOP', 'SM-test-stop', 'STOP')
    await inbound('six months', 'SM-test-later')
    expect(mocks.optedOut).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ optOutType: 'STOP' }),
    )
    expect(tables.cleaning_reminder_prompts[0].status).toBe('declined')
    expect(tables.cleaning_reminders).toHaveLength(0)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('skips a blacklisted sender and ignores an expired prompt', async () => {
    mocks.blacklisted.mockResolvedValueOnce(true)
    await inbound('6 months')
    expect(mocks.relay).not.toHaveBeenCalled()
    tables.cleaning_reminder_prompts[0].sent_at = new Date(
      Date.now() - 8 * 86400000,
    ).toISOString()
    await inbound('6 months', 'SM-test-expired')
    expect(mocks.relay).toHaveBeenCalledWith(
      expect.objectContaining({ message: '6 months' }),
    )
    expect(tables.cleaning_reminders).toHaveLength(0)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('does not revive an older prompt after a newer one has been resolved', async () => {
    tables.cleaning_reminder_prompts.push({
      ...tables.cleaning_reminder_prompts[0],
      id: 'newer-prompt',
      appointment_id: 'newer-job',
      sent_at: new Date(Date.now() - 30_000).toISOString(),
      status: 'declined',
    })
    await inbound('6 months please')
    expect(tables.cleaning_reminders).toHaveLength(0)
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('claims a prompt once when two different replies arrive together', async () => {
    await Promise.all([
      inbound('6 months please', 'SM-test-first'),
      inbound('A year would be great', 'SM-test-second'),
    ])
    expect(tables.cleaning_reminders).toHaveLength(1)
    expect(mocks.send).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'preserves a staff reminder already set or inserted concurrently (race=%s)',
    async (race) => {
      conflictOnInsert = race
      if (!race) {
        tables.cleaning_reminders.push({
          id: 'staff',
          appointment_id: 'job',
          interval_months: 12,
          status: 'pending',
          source: 'staff_invoice',
        })
      }
      expect((await inbound('6 months please')).status).toBe(200)
      expect(tables.cleaning_reminders).toEqual([
        expect.objectContaining({
          id: 'staff',
          status: 'pending',
          interval_months: 12,
        }),
      ])
      expect(mocks.send).not.toHaveBeenCalled()
      expect(tables.cleaning_reminder_prompts[0].status).toBe('sent')
    },
  )
})
