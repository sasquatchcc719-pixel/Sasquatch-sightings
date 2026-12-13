import { describe, expect, it } from 'vitest'
import { findCustomerSmsOptIns, SMS_OPT_IN_REPLY } from './customer-sms-opt-ins'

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
