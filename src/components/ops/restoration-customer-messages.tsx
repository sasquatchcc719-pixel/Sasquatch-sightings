'use client'

import { useState } from 'react'
import { ChevronDown, MessageSquare } from 'lucide-react'
import type { CustomerTextMessage } from '@/lib/ops/customer-text-history'
import { CustomerTextHistory } from './customer-text-history'

export function RestorationCustomerMessages({
  projectId,
  className,
}: {
  projectId: string
  className: string
}) {
  const [messages, setMessages] = useState<CustomerTextMessage[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  async function load() {
    if (loading) return
    setLoading(true)
    setFailed(false)
    try {
      const response = await fetch(`/api/admin/ops/restoration/projects/${projectId}/messages`, {
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Could not load text messages')
      const data = await response.json()
      setMessages(data.messages)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <details className={`${className} group/messages`}
      onToggle={event => { if (event.currentTarget.open) void load() }}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md text-lg font-semibold group-open/messages:mb-3 [&::-webkit-details-marker]:hidden">
        <MessageSquare className="size-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
        <span>Text messages</span>
        {messages && <span className="text-muted-foreground text-sm font-normal tabular-nums">{messages.length}</span>}
        <ChevronDown className="text-muted-foreground ml-auto size-4 shrink-0 group-open/messages:rotate-180" aria-hidden="true" />
      </summary>
      {loading && <p role="status" className="text-muted-foreground text-sm">Loading customer texts…</p>}
      {failed && (
        <p role="status" className="text-muted-foreground text-sm">
          Could not load customer texts.{' '}
          <button type="button" className="underline" onClick={() => void load()}>Retry</button>
        </p>
      )}
      {messages && <CustomerTextHistory messages={messages} />}
      {!loading && !failed && messages?.length === 0 && (
        <p className="text-muted-foreground text-sm">No text messages on file.</p>
      )}
    </details>
  )
}
