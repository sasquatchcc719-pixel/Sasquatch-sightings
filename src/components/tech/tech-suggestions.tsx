'use client'

import { useQuery } from '@tanstack/react-query'
import { Lightbulb, X } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { type FormEvent, useRef, useState } from 'react'
import {
  defaultTechSuggestionSettings,
  techSuggestionSettingKeys,
  techSuggestionSettings,
  type TechSuggestionSetting,
  type TechSuggestionSettings,
} from '@/lib/tech/suggestions'

export function useTechSuggestionSettings(enabled = true) {
  const { data } = useQuery({
    queryKey: ['tech-suggestion-settings'],
    enabled,
    queryFn: async (): Promise<TechSuggestionSettings> => {
      const response = await fetch('/api/tech/suggestions', {
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Could not load settings.')
      return response.json()
    },
    staleTime: 10_000,
    refetchInterval: 15_000,
  })
  return enabled && data ? data : defaultTechSuggestionSettings
}

export function TechSuggestionButton({
  className = '',
}: {
  className?: string
}) {
  const pathname = usePathname()
  const dialog = useRef<HTMLDialogElement>(null)
  const requestId = useRef<string | null>(null)
  const inFlight = useRef(false)
  const [screen, setScreen] = useState('')
  const [message, setMessage] = useState('')
  const [setting, setSetting] = useState<TechSuggestionSetting | ''>('')
  const [value, setValue] = useState(false)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<'sent' | 'saved' | null>(null)
  const [error, setError] = useState('')
  const current = useTechSuggestionSettings()

  function open() {
    if (screen !== pathname || result) {
      requestId.current = null
      setMessage('')
      setSetting('')
      setResult(null)
      setError('')
    }
    setScreen(pathname)
    dialog.current?.showModal()
  }

  function changeSetting(next: TechSuggestionSetting | '') {
    requestId.current = null
    setSetting(next)
    if (next) setValue(!current[next])
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current || !message.trim()) return

    inFlight.current = true
    setPending(true)
    setError('')
    requestId.current ??= crypto.randomUUID()
    try {
      const response = await fetch('/api/tech/suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: requestId.current,
          screen,
          message,
          change: setting ? { setting, value } : null,
        }),
      })
      const data = await response.json()
      if (response.status === 409) requestId.current = null
      if (!response.ok)
        throw new Error(data.error || 'Could not send your suggestion.')
      setResult(data.notified ? 'sent' : 'saved')
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not send your suggestion.',
      )
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  const labels = setting ? techSuggestionSettings[setting] : null

  return (
    <>
      <button
        type="button"
        aria-label="Suggest a change"
        title="Suggest a change"
        onClick={open}
        className={`inline-grid size-11 shrink-0 place-items-center rounded-full text-amber-200 hover:bg-amber-300/10 focus-visible:outline-2 focus-visible:outline-amber-300 print:hidden ${className}`}
      >
        <span className="grid size-7 place-items-center rounded-full border border-amber-300/30 bg-slate-950 shadow-sm">
          <Lightbulb aria-hidden="true" size={15} />
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="tech-suggestion-title"
        onCancel={(event) => {
          if (inFlight.current) event.preventDefault()
        }}
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-slate-700 bg-slate-950 p-5 text-slate-100 shadow-2xl backdrop:bg-black/65 print:hidden"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="tech-suggestion-title" className="text-lg font-semibold">
              Suggest a change
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Charles will review your suggestion.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close suggestions"
            disabled={pending}
            onClick={() => dialog.current?.close()}
            className="grid size-10 shrink-0 place-items-center rounded-lg hover:bg-white/10"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </div>

        {result ? (
          <p
            role="status"
            className="rounded-lg bg-emerald-400/10 p-3 text-sm text-emerald-200"
          >
            {result === 'sent'
              ? 'Suggestion saved and Charles was notified.'
              : 'Suggestion saved in Charles’s inbox. The Telegram alert was unavailable.'}
          </p>
        ) : (
          <form onSubmit={submit} className="grid gap-3">
            <fieldset disabled={pending} className="grid gap-3">
              <label className="grid gap-1 text-sm">
                What would you change?
                <select
                  className="rounded-lg border border-slate-700 bg-slate-900 p-2.5"
                  value={setting}
                  onChange={(event) =>
                    changeSetting(
                      event.target.value as TechSuggestionSetting | '',
                    )
                  }
                >
                  <option value="">Something else</option>
                  {techSuggestionSettingKeys.map((key) => (
                    <option key={key} value={key}>
                      {techSuggestionSettings[key].label}
                    </option>
                  ))}
                </select>
              </label>
              {labels && (
                <label className="grid gap-1 text-sm">
                  Proposed setting
                  <select
                    className="rounded-lg border border-slate-700 bg-slate-900 p-2.5"
                    value={String(value)}
                    onChange={(event) => {
                      requestId.current = null
                      setValue(event.target.value === 'true')
                    }}
                  >
                    <option value="true">{labels.enabled}</option>
                    <option value="false">{labels.disabled}</option>
                  </select>
                </label>
              )}
              <label className="grid gap-1 text-sm">
                Your suggestion
                <textarea
                  required
                  maxLength={2000}
                  rows={4}
                  className="rounded-lg border border-slate-700 bg-slate-900 p-2.5"
                  value={message}
                  onChange={(event) => {
                    requestId.current = null
                    setMessage(event.target.value)
                  }}
                />
              </label>
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-red-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={pending || !message.trim()}
              className="rounded-lg bg-amber-300 px-4 py-2.5 text-sm font-semibold text-slate-950 disabled:opacity-50"
            >
              {pending ? 'Sending…' : 'Send suggestion'}
            </button>
          </form>
        )}
      </dialog>
    </>
  )
}
