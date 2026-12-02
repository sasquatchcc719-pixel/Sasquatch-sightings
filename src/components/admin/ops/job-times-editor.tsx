'use client'

import { useId, useState, type FormEvent } from 'react'
import { Clock, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mountainDateKey } from '@/lib/ops/timesheet-pay'

export type JobTimeFields = {
  status: string
  updated_at?: string | null
  on_my_way_at?: string | null
  completed_at?: string | null
}

export function canEditAppointmentJobTimes(
  appointment: JobTimeFields & {
    kind?: string
    parked_at?: string | null
    restoration_project_id?: string | null
    visit_type?: string | null
  },
) {
  return (
    appointment.kind === 'service' &&
    !appointment.parked_at &&
    !appointment.restoration_project_id &&
    !appointment.visit_type &&
    ['booked', 'confirmed', 'on_my_way', 'in_progress', 'completed'].includes(
      appointment.status,
    )
  )
}

type Props = {
  appointment: JobTimeFields & { id: string }
  disabled?: boolean
  onSaved: (changes: JobTimeFields & { payment_status: string }) => void
}

const mountainTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Denver',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function localInputValue(timestamp?: string | null) {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  return `${mountainDateKey(date)}T${mountainTime.format(date)}`
}

export function JobTimesEditor({ appointment, disabled, onSaved }: Props) {
  const headingId = useId()
  const [original, setOriginal] = useState<JobTimeFields | null>(null)
  const [onMyWay, setOnMyWay] = useState('')
  const [completed, setCompleted] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const isClosed = (original ?? appointment).status === 'completed'

  function openEditor() {
    setOriginal(appointment)
    setOnMyWay(localInputValue(appointment.on_my_way_at))
    setCompleted(isClosed ? localInputValue(appointment.completed_at) : '')
    setError('')
    setMessage('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!original || saving || disabled) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch(
        `/api/admin/ops/appointments/${appointment.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job_times: {
              expected_updated_at: original.updated_at ?? null,
              ...(onMyWay !== localInputValue(original.on_my_way_at)
                ? { on_my_way_local: onMyWay || null }
                : {}),
              ...(!isClosed ||
              completed !== localInputValue(original.completed_at)
                ? { completed_local: completed }
                : {}),
            },
          }),
        },
      )
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error || 'Could not save job times.')
      }

      onSaved({
        status: result.appointment.status,
        updated_at: result.appointment.updated_at,
        on_my_way_at: result.appointment.on_my_way_at,
        completed_at: result.appointment.completed_at,
        payment_status: result.appointment.payment_status,
      })
      setOriginal(null)
      setMessage(
        isClosed
          ? 'Job times updated in Stats.'
          : 'Job closed. Times saved in Stats.',
      )
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not save job times.',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-4">
      {original ? (
        <form
          aria-labelledby={headingId}
          onSubmit={save}
          className="border-border/60 bg-muted/30 space-y-3 rounded-xl border p-4"
        >
          <h4 id={headingId} className="text-sm font-semibold">
            {isClosed ? 'Edit Job Times' : 'Close With Actual Times'}
          </h4>
          <p className="text-muted-foreground text-sm">
            Enter Mountain Time. Stats use the scheduled duration if On My Way
            is blank.
          </p>
          <div className="grid gap-3 xl:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${headingId}-start`}>On My Way (optional)</Label>
              <Input
                id={`${headingId}-start`}
                type="datetime-local"
                className="w-full"
                value={onMyWay}
                disabled={saving || disabled}
                onChange={(event) => setOnMyWay(event.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${headingId}-finish`}>Completed At</Label>
              <Input
                id={`${headingId}-finish`}
                type="datetime-local"
                className="w-full"
                required
                value={completed}
                disabled={saving || disabled}
                onChange={(event) => setCompleted(event.target.value)}
              />
            </div>
          </div>
          {!isClosed && (
            <p className="text-muted-foreground text-sm">
              This is a quiet close. Any existing invoice follows the usual
              billing process.
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving || disabled}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {isClosed ? 'Save Job Times' : 'Save Times and Close'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setOriginal(null)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={openEditor}
        >
          <Clock className="mr-2 h-4 w-4" />
          {isClosed ? 'Edit Job Times' : 'Close With Actual Times'}
        </Button>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm text-green-600">
          {message}
        </p>
      )}
    </div>
  )
}
