import type { createAdminClient } from '@/supabase/server'

export type CustomerTextMessage = {
  direction: 'inbound' | 'outbound'
  content: string
  timestamp: string | null
  sentBy: string | null
}

export async function loadCustomerTextHistory(
  supabase: ReturnType<typeof createAdminClient>,
  customerId: string,
  options: {
    limits?: { conversations: number; messages: number }
    includeSentTexts?: boolean
    invoiceId?: string | null
  } = {},
): Promise<CustomerTextMessage[]> {
  const { limits } = options
  const collected: CustomerTextMessage[] = []
  const seen = new Set<string>()
  const pageSize = limits?.conversations ?? 50
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('conversations')
      .select('messages')
      .eq('ops_customer_id', customerId)
      .order('updated_at', { ascending: false })
      .order('id')
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    for (const { messages } of data ?? []) {
      if (!Array.isArray(messages)) continue
      for (const row of messages) {
        if (!row || (row.role !== 'user' && row.role !== 'assistant')) continue
        const content = typeof row.content === 'string' ? row.content.trim() : ''
        if (!content) continue
        const sid = typeof row.twilio_sid === 'string' ? row.twilio_sid : null
        if (sid && seen.has(sid)) continue
        if (sid) seen.add(sid)
        collected.push({
          direction: row.role === 'user' ? 'inbound' : 'outbound',
          content,
          timestamp: typeof row.timestamp === 'string' ? row.timestamp : null,
          sentBy: typeof row.sent_by === 'string' ? row.sent_by : null,
        })
      }
    }
    if (limits || !data || data.length < pageSize) break
  }

  if (options.includeSentTexts) {
    for (let offset = 0; ; offset += pageSize) {
      const logs = supabase.from('sms_logs')
        .select('message_content, sent_at, sent_by, twilio_sid')
        .in('status', ['sent', 'delivered'])
      const invoiceId = options.invoiceId
      const { data, error } = await (invoiceId
        ? logs.or(`customer_id.eq.${customerId},invoice_id.eq.${invoiceId}`)
        : logs.eq('customer_id', customerId))
        .order('sent_at')
        .order('id')
        .range(offset, offset + pageSize - 1)
      if (error) throw error
      for (const row of data ?? []) {
        const content = row.message_content?.trim()
        if (!content || (row.twilio_sid && seen.has(row.twilio_sid))) continue
        if (row.twilio_sid) seen.add(row.twilio_sid)
        collected.push({
          direction: 'outbound',
          content,
          timestamp: row.sent_at,
          sentBy: row.sent_by,
        })
      }
      if (!data || data.length < pageSize) break
    }
  }

  const time = (stamp: string | null) => (stamp && Date.parse(stamp)) || 0
  collected.sort((a, b) => time(a.timestamp) - time(b.timestamp))
  return limits ? collected.slice(-limits.messages) : collected
}
