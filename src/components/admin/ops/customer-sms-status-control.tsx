'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  customerSmsStatusLabels,
  smsOptInMethods,
  type CustomerSmsStatus,
  type ManualSmsStatusChange,
  type SmsOptInMethod,
} from '@/lib/ops/customer-sms-status'
import { normalizeFillPhone } from '@/lib/ops/tomorrow-fill-rules'

const styles = {
  unknown: 'bg-secondary text-secondary-foreground',
  opted_in: 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200',
  opted_out: 'bg-rose-500/20 text-rose-800 dark:text-rose-200',
}

type SavedStatus = 'opted_in' | 'opted_out'

export function CustomerSmsStatusControl({
  customerId,
  label,
  phone,
  status,
  onSaved,
}: {
  customerId: string
  label: string
  phone: string
  status?: CustomerSmsStatus
  onSaved: (status: SavedStatus) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [pending, setPending] = useState<SavedStatus | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const canUpdate = Boolean(
    status && status !== 'opted_out' && normalizeFillPhone(phone),
  )

  useEffect(() => {
    if (pending && !dialog.current?.open) dialog.current?.showModal()
  }, [pending])

  function open(next: SavedStatus) {
    setError('')
    setNotice('')
    setPending(next)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pending || saving) return
    const form = new FormData(event.currentTarget)
    const change: ManualSmsStatusChange =
      pending === 'opted_in'
        ? {
            status: 'opted_in',
            phone,
            method: String(form.get('method')) as SmsOptInMethod,
            consentDate: String(form.get('date')),
            evidence: String(form.get('evidence')),
            agreement: String(form.get('agreement')),
            confirmed: true,
          }
        : { status: 'opted_out', phone }
    setSaving(true)
    setError('')
    try {
      const response = await fetch(
        `/api/admin/ops/customers/${customerId}/sms-status`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(change),
        },
      )
      const result = await response.json()
      if (!response.ok || result.status !== pending)
        throw new Error(result.error || 'Could not record the SMS status.')
      dialog.current?.close()
      setNotice('SMS status saved.')
      onSaved(result.status)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not record the SMS status.',
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground text-xs font-medium">
        SMS marketing
      </span>
      <div
        role="group"
        aria-label={`SMS marketing status for ${label}`}
        className="border-border/70 bg-background/35 inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border p-0.5"
      >
        {(Object.keys(customerSmsStatusLabels) as CustomerSmsStatus[]).map(
          (option) => (
            <button
              key={option}
              type="button"
              aria-pressed={status === option}
              disabled={option === 'unknown' || status === option || !canUpdate}
              title={
                option === 'unknown'
                  ? 'No verified SMS permission or opt-out on file'
                  : undefined
              }
              onClick={() => {
                if (option !== 'unknown') open(option)
              }}
              className={`focus-visible:ring-ring rounded-md px-2.5 py-1 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none ${
                status === option
                  ? styles[option]
                  : 'text-muted-foreground enabled:hover:bg-accent disabled:opacity-60'
              }`}
            >
              {customerSmsStatusLabels[option]}
            </button>
          ),
        )}
      </div>
      {!status && (
        <span className="text-muted-foreground text-xs">
          Status unavailable
        </span>
      )}
      {notice && (
        <span role="status" className="text-muted-foreground text-xs">
          {notice}
        </span>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        className="bg-card text-card-foreground border-border fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100%-2rem))] overflow-y-auto rounded-xl border p-5 shadow-xl backdrop:bg-black/60"
        onClose={() => setPending(null)}
        onCancel={(event) => {
          if (saving) event.preventDefault()
        }}
      >
        {pending && (
          <form className="space-y-4" onSubmit={save}>
            <div>
              <h3 id={`${id}-title`} className="text-lg font-semibold">
                {pending === 'opted_in'
                  ? 'Record SMS opt-in'
                  : 'Record SMS opt-out'}
              </h3>
              <p className="text-muted-foreground mt-1 text-sm">
                {label} · {phone}
              </p>
            </div>
            {pending === 'opted_in' ? (
              <>
                <p className="text-muted-foreground text-sm">
                  Record the customer’s written permission for promotional
                  texts. If you’re on a call, ask them to confirm by text or
                  sign a form.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-method`}>Permission method</Label>
                    <select
                      id={`${id}-method`}
                      name="method"
                      className="border-input bg-background h-9 w-full rounded-md border px-2 text-sm"
                      defaultValue=""
                      required
                    >
                      <option value="" disabled>
                        Choose a method
                      </option>
                      {Object.entries(smsOptInMethods).map(([value, text]) => (
                        <option key={value} value={value}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-date`}>Date they agreed</Label>
                    <Input id={`${id}-date`} name="date" type="date" required />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-evidence`}>Evidence reference</Label>
                  <Input
                    id={`${id}-evidence`}
                    name="evidence"
                    placeholder="Message ID, form ID, or link to the record"
                    required
                    maxLength={400}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-agreement`}>
                    What the customer agreed to
                  </Label>
                  <Textarea
                    id={`${id}-agreement`}
                    name="agreement"
                    placeholder="Paste the consent language and their approval"
                    required
                    maxLength={4000}
                  />
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    className="mt-1"
                    name="confirmed"
                    type="checkbox"
                    required
                  />
                  <span>
                    I reviewed the written permission for promotional texts to
                    this number.
                  </span>
                </label>
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                Record that this customer opted out of promotional texts.
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => dialog.current?.close()}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving
                  ? 'Saving…'
                  : pending === 'opted_in'
                    ? 'Record opt-in'
                    : 'Record opt-out'}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  )
}
