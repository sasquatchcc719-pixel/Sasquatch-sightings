'use client'

import { useEffect, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

type Preview = {
  phone: string
  reply: string
  total: number
  candidates: Array<{
    sid: string
    name: string
    phoneEnding: string
    receivedAt: string
  }>
}

const endpoint = '/api/admin/ops/customers/sms-opt-ins'
const receivedTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'America/Denver',
})

async function loadPreview(): Promise<Preview> {
  const response = await fetch(endpoint, { cache: 'no-store' })
  const payload = await response.json()
  if (!response.ok)
    throw new Error(payload.error || 'Opt-in replies could not be loaded.')
  return payload
}

export function CustomerSmsOptIns() {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    loadPreview()
      .then((data) => {
        if (live) setPreview(data)
      })
      .catch((err) => {
        if (live) setError(err.message)
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [])

  const invitation = preview
    ? `Want offers from Sasquatch Carpet Cleaning? Text the following to ${preview.phone} to sign up. Signing up is optional and isn't required for service.\n\n${preview.reply}\n\nPrivacy: https://sightings.sasquatchcarpet.com/privacy\nTerms: https://sightings.sasquatchcarpet.com/terms`
    : ''

  async function refresh() {
    setBusy(true)
    setError('')
    try {
      setPreview(await loadPreview())
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Opt-in replies could not be loaded.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function recordReplies() {
    if (!preview?.candidates.length || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageSids: preview.candidates.map(({ sid }) => sid),
        }),
      })
      const result = await response.json()
      if (!response.ok)
        throw new Error(result.error || 'Opt-ins could not be recorded.')
      setNotice(
        `${result.recorded} ${result.recorded === 1 ? 'opt-in' : 'opt-ins'} recorded.`,
      )
      setPreview(null)
      setPreview(await loadPreview())
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Opt-ins could not be recorded.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(invitation)
      setNotice('Invitation copied.')
    } catch {
      setNotice('Select the invitation text to copy it.')
    }
  }

  return (
    <Card
      id="customer-sms-opt-ins"
      aria-labelledby="sms-opt-in-heading"
      className="border-border/60 bg-card/80 gap-4 p-5 shadow-sm"
    >
      <div>
        <h3 id="sms-opt-in-heading" className="text-lg font-semibold">
          Bulk SMS opt-in
        </h3>
        <p className="text-muted-foreground mt-1 text-sm">
          Share the invitation publicly. Sightings matches replies from the
          business texting line to the customer list and respects opt-outs.
        </p>
      </div>
      {preview && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="sms-opt-in-invitation"
              className="text-sm font-medium"
            >
              Public invitation
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyInvitation}
            >
              <Copy className="size-4" aria-hidden="true" /> Copy invitation
            </Button>
          </div>
          <textarea
            id="sms-opt-in-invitation"
            className="border-border bg-background text-foreground w-full rounded-md border p-3 text-sm"
            rows={5}
            readOnly
            value={invitation}
          />
        </div>
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">Verified replies</h4>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={refresh}
          >
            <RefreshCw className="size-4" aria-hidden="true" /> Refresh replies
          </Button>
        </div>
        {busy && (
          <p className="text-muted-foreground text-sm" role="status">
            Checking customer replies…
          </p>
        )}
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="text-sm" role="status">
            {notice}
          </p>
        )}
        {preview?.candidates.length ? (
          <>
            <ul className="border-border max-h-56 divide-y overflow-y-auto rounded-md border">
              {preview.candidates.map((record) => (
                <li
                  key={record.sid}
                  className="flex flex-wrap items-center justify-between gap-1 px-3 py-2 text-sm"
                >
                  <span>
                    {record.name}{' '}
                    <span className="text-muted-foreground">
                      · •••• {record.phoneEnding}
                    </span>
                  </span>
                  <time
                    dateTime={record.receivedAt}
                    className="text-muted-foreground text-xs"
                  >
                    {receivedTime.format(new Date(record.receivedAt))} MT
                  </time>
                </li>
              ))}
            </ul>
            {preview.total > preview.candidates.length && (
              <p className="text-muted-foreground text-sm">
                Showing the first {preview.candidates.length} of {preview.total}{' '}
                replies.
              </p>
            )}
            <Button
              type="button"
              size="sm"
              disabled={busy || Boolean(error)}
              onClick={recordReplies}
            >
              Record {preview.candidates.length}{' '}
              {preview.candidates.length === 1 ? 'opt-in' : 'opt-ins'}
            </Button>
          </>
        ) : preview && !busy && !error ? (
          <p className="text-muted-foreground text-sm">
            No new verified replies to record.
          </p>
        ) : null}
      </div>
    </Card>
  )
}
