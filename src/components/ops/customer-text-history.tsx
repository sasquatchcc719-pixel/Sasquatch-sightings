import type { CustomerTextMessage } from '@/lib/ops/customer-text-history'

const genericSenders = new Set([
  'admin', 'admin_external', 'harry', 'system', 'ai', 'assistant', 'bot',
])
const timestampFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

export function CustomerTextHistory({ messages }: { messages: CustomerTextMessage[] }) {
  return (
    <div className="max-h-80 space-y-2 overflow-y-auto overscroll-contain">
      {messages.map((msg, index) => {
        const inbound = msg.direction === 'inbound'
        const sender = inbound ? 'Customer'
          : msg.sentBy && !genericSenders.has(msg.sentBy.toLowerCase().trim()) ? msg.sentBy : 'Us'
        const time = msg.timestamp ? Date.parse(msg.timestamp) : NaN
        return (
          <div key={index} className={`flex flex-col ${inbound ? 'items-start' : 'items-end'}`}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere] ${
              inbound ? 'bg-background text-foreground border-border/60 border' : 'bg-green-600 text-white'
            }`}>
              {msg.content}
            </div>
            <span className="text-muted-foreground mt-0.5 text-[11px]">
              {sender}{Number.isFinite(time) ? ` · ${timestampFormat.format(time)}` : ''}
            </span>
          </div>
        )
      })}
    </div>
  )
}
