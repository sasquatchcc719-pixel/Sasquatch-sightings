'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { type TechSuggestion } from '@/lib/tech/suggestions'
import { reviewTechSuggestion } from './actions'

export function TechSuggestionReview({
  suggestion,
}: {
  suggestion: TechSuggestion
}) {
  const [state, action, pending] = useActionState(reviewTechSuggestion, {})
  if (suggestion.status !== 'pending' && suggestion.status !== 'approved')
    return null

  const stateInQueue = suggestion.codex_state
  if (stateInQueue === 'queued' || stateInQueue === 'running') return null

  const decisions =
    suggestion.status === 'approved'
      ? [
          ...(stateInQueue === 'ready'
            ? []
            : [
                {
                  value: 'queue',
                  label: stateInQueue ? 'Retry Codex' : 'Send to Codex',
                },
              ]),
          { value: 'implement', label: 'Mark implemented' },
        ]
      : [
          {
            value: 'approve',
            label: suggestion.setting
              ? 'Approve & apply setting'
              : 'Approve & send to Codex',
          },
          { value: 'dismiss', label: 'Dismiss' },
        ]

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        {decisions.map(({ value, label }) => (
          <form key={value} action={action}>
            <input type="hidden" name="id" value={suggestion.id} />
            <input type="hidden" name="decision" value={value} />
            <Button
              size="sm"
              type="submit"
              variant={
                value === 'approve' || value === 'queue' ? 'default' : 'outline'
              }
              className={
                value === 'approve' || value === 'queue'
                  ? 'bg-emerald-300 text-slate-950 hover:bg-emerald-200'
                  : 'border-white/20 bg-white/5 text-slate-100 hover:bg-white/10 hover:text-white'
              }
              disabled={pending}
            >
              {label}
            </Button>
          </form>
        ))}
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-red-400">
          {state.error}
        </p>
      )}
    </div>
  )
}
