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

  const decisions =
    suggestion.status === 'approved'
      ? [{ value: 'implement', label: 'Mark implemented' }]
      : [
          {
            value: 'approve',
            label: suggestion.setting
              ? 'Approve & apply setting'
              : 'Approve for implementation',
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
              variant={value === 'approve' ? 'default' : 'outline'}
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
