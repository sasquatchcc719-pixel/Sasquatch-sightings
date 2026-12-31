import { describe, expect, it } from 'vitest'
import { loadCustomerTextHistory } from './customer-text-history'

function fixture() {
  const queries: [string, string, unknown][] = []
  const db = {
    from(table: string) {
      return {
        select() { return this },
        eq(key: string, value: string) { queries.push([table, key, value]); return this },
        in(key: string, value: string[]) { queries.push([table, key, value]); return this },
        or(value: string) { queries.push([table, 'or', value]); return this },
        order() { return this },
        range() {
          const data = table === 'conversations' ? [{ messages: [
            { role: 'assistant', content: 'I can be there at noon.', timestamp: '2026-12-31T15:00:00Z', twilio_sid: 'sent-1' },
            { role: 'user', content: 'Please use the side door.', timestamp: '2026-12-31T13:00:00Z' },
            { role: 'system', content: 'Internal context' },
          ] }] : [
            { message_content: 'I can be there at noon.', sent_at: '2026-12-31T15:00:01Z', twilio_sid: 'sent-1' },
            { message_content: 'Payment link', sent_at: '2026-12-31T16:00:00Z', twilio_sid: 'sent-2' },
          ]
          return Promise.resolve({ data, error: null })
        },
      }
    },
  }
  return { db: db as never, queries }
}

describe('customer text history', () => {
  it('reads project customer records, merging sent texts once and omitting internal messages', async () => {
    const { db, queries } = fixture()
    const history = await loadCustomerTextHistory(db, 'customer-a', { includeSentTexts: true, invoiceId: 'invoice-a' })
    expect(queries).toEqual([
      ['conversations', 'ops_customer_id', 'customer-a'],
      ['sms_logs', 'status', ['sent', 'delivered']],
      ['sms_logs', 'or', 'customer_id.eq.customer-a,invoice_id.eq.invoice-a'],
    ])
    expect(history.map(({ direction, content }) => [direction, content])).toEqual([
      ['inbound', 'Please use the side door.'],
      ['outbound', 'I can be there at noon.'],
      ['outbound', 'Payment link'],
    ])
  })

  it('keeps the regular invoice conversation-only limit', async () => {
    const { db, queries } = fixture()
    const history = await loadCustomerTextHistory(db, 'customer-a', { limits: { conversations: 5, messages: 1 } })
    expect(queries).toEqual([['conversations', 'ops_customer_id', 'customer-a']])
    expect(history).toHaveLength(1)
    expect(history[0].content).toBe('I can be there at noon.')
  })
})
