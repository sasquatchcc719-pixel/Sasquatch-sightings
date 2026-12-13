import { describe, expect, it } from 'vitest'
import {
  findCustomerSmsOptIns,
  getCustomerSmsStatuses,
  SMS_OPT_IN_REPLY,
} from './customer-sms-opt-ins'

const sid = `SM${'a'.repeat(32)}`
const businessPhone = '+17195550100'
const customerPhone = '+17195550124'
const receivedAt = '2026-11-20T18:00:00Z'

function input() {
  return {
    businessPhone,
    messages: [
      {
        content: SMS_OPT_IN_REPLY,
        agent: 'inbound_sms',
        channel: 'sms',
        role: 'user',
        from_identity: customerPhone,
        session_id: 'conversation',
        metadata: { twilio_sid: sid, to_number: businessPhone },
      },
    ],
    inboundReceipts: [
      {
        status: 'persisted',
        message_sid: sid,
        conversation_id: 'conversation',
        received_at: receivedAt,
        event_payload: { channel: 'sms', message_id: sid },
      },
    ],
    customers: [
      {
        id: 'customer-1',
        phone: '(719) 555-0124',
        full_name: 'Example Customer',
      },
    ],
    consentStates: [] as Record<string, unknown>[],
    consentEvents: [] as Record<string, unknown>[],
    blacklist: [] as Record<string, unknown>[],
    contactHistory: [] as Record<string, unknown>[],
  }
}

describe('Verified bulk customer SMS opt-ins', () => {
  it('matches a real consent reply to its persisted receipt and catalog phone', () => {
    expect(findCustomerSmsOptIns(input())).toEqual([
      {
        sid,
        phone: customerPhone,
        customerId: 'customer-1',
        name: 'Example Customer',
        receivedAt,
      },
    ])
  })

  it('requires the explicit reply, an inbound sender and a matching receipt for the business line', () => {
    const { messages, inboundReceipts } = input()
    for (const message of [
      { ...messages[0], content: 'YES' },
      { ...messages[0], role: 'assistant' },
      {
        ...messages[0],
        metadata: { twilio_sid: sid, to_number: '+17195550199' },
      },
      { ...messages[0], session_id: 'different-thread' },
    ]) {
      expect(
        findCustomerSmsOptIns({ ...input(), messages: [message] }),
      ).toEqual([])
    }
    expect(findCustomerSmsOptIns({ ...input(), inboundReceipts: [] })).toEqual(
      [],
    )
    expect(
      findCustomerSmsOptIns({
        ...input(),
        inboundReceipts: [{ ...inboundReceipts[0], status: 'processing' }],
      }),
    ).toEqual([])
  })

  it('preserves opt-outs, blacklist entries, and do-not-contact flags across phone formats', () => {
    for (const override of [
      {
        consentStates: [
          {
            customer_id: 'other-record',
            phone_normalized: '7195550124',
            status: 'opted_out',
          },
        ],
      },
      { consentEvents: [{ customer_id: 'customer-1', action: 'opted_out' }] },
      { blacklist: [{ phone: '719-555-0124' }] },
      {
        contactHistory: [
          { ops_customer_id: 'customer-1', do_not_contact: true },
        ],
      },
    ]) {
      expect(findCustomerSmsOptIns({ ...input(), ...override })).toEqual([])
    }
  })

  it('excludes ambiguous matches and evidence that has already been saved', () => {
    const { customers } = input()
    expect(
      findCustomerSmsOptIns({
        ...input(),
        customers: [...customers, { ...customers[0], id: 'customer-2' }],
      }),
    ).toEqual([])
    expect(
      findCustomerSmsOptIns({
        ...input(),
        consentEvents: [
          {
            action: 'owner_attested_existing_permission',
            evidence_ref: `twilio-sms:${sid}#customer=customer-1`,
          },
        ],
      }),
    ).toEqual([])
  })
})

describe('Per-customer SMS marketing status', () => {
  it('requires evidence for the current phone and prioritizes STOP', () => {
    const history = input()
    const owner = [{ user_id: 'owner-1', role: 'owner', is_active: true }]
    const customer = history.customers[0]
    const state = (data = history, staff = owner) =>
      getCustomerSmsStatuses(data.customers, data, staff).get(customer.id)

    const consent = {
      customer_id: customer.id,
      phone_normalized: customerPhone,
      status: 'opted_in',
      disclosure: SMS_OPT_IN_REPLY,
    }
    expect(state({ ...history, consentStates: [consent] })).toBe('unknown')
    expect(
      state({
        ...history,
        consentStates: [{ ...consent, consented_at: receivedAt }],
      }),
    ).toBe('opted_in')
    const event = {
      action: 'owner_attested_existing_permission',
      source: 'owner_attestation',
      customer_id: customer.id,
      phone: customerPhone,
      user_id: 'owner-1',
      consent_text: SMS_OPT_IN_REPLY,
      owner_attested_at: receivedAt,
      evidence_ref: 'text-message-123#customer=customer-1',
    }
    const attested = { ...history, consentEvents: [event] }
    expect(state(attested)).toBe('opted_in')
    expect(state(attested, [])).toBe('unknown')
    expect(
      state({
        ...attested,
        customers: [{ ...customer, phone: '+17195550199' }],
      }),
    ).toBe('unknown')
    expect(
      state({
        ...attested,
        consentEvents: [event, { action: 'opted_out', phone: customerPhone }],
      }),
    ).toBe('opted_out')
  })
})

it('uses the same Opted in state for Housecall Pro records tied to the current phone', () => {
  const history = input()
  const imported = {
    customer_id: history.customers[0].id,
    phone: customerPhone,
    export_observed_at: '2026-04-03T02:59:18Z',
  }
  const state = (
    archive: Record<string, unknown>[],
    consentEvents = history.consentEvents,
  ) =>
    getCustomerSmsStatuses(
      history.customers,
      {
        ...history,
        consentEvents,
        housecallOptIns: archive,
      },
      [],
      new Date('2026-12-12T19:00:00Z'),
    ).get(imported.customer_id)
  expect(state([imported])).toBe('opted_in')
  expect(state([{ ...imported, phone: '+17195550199' }])).toBe('unknown')
  expect(
    state([{ ...imported, export_observed_at: '2027-01-01T00:00:00Z' }]),
  ).toBe('unknown')
  expect(
    state([imported], [{ action: 'opted_out', phone: customerPhone }]),
  ).toBe('opted_out')
})
