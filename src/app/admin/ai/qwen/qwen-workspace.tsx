'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Code2,
  FolderGit2,
  Laptop,
  MessageCircle,
  Send,
  Square,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

const bridge = 'http://127.0.0.1:11435'
const model = 'qwen3:4b'

type Message = { role: 'user' | 'assistant'; content: string }
type Proposal = { id?: string; summary: string; patch?: string }
type Mode = 'chat' | 'code'

async function localRequest<T>(
  key: string,
  route: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const options: RequestInit & { targetAddressSpace: 'loopback' } = {
    targetAddressSpace: 'loopback',
    method: body ? 'POST' : 'GET',
    headers: body
      ? { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
      : { Authorization: `Bearer ${key}` },
    body: body ? JSON.stringify(body) : undefined,
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  }
  let response: Response
  try {
    response = await fetch(bridge + route, options)
  } catch (cause) {
    if (signal?.aborted) throw cause
    throw new Error(
      'Could not connect to this Mac. Allow local network access in Chrome and check that the Sightings companion is running.',
    )
  }
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'The local request failed.')
  return result as T
}

export function QwenWorkspace({ ownerId }: { ownerId: string }) {
  const storageKey = `sightings:qwen-pairing:${ownerId}`
  const [mode, setMode] = useState<Mode>('chat')
  const [pairingCode, setPairingCode] = useState('')
  const [key, setKey] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [transcript, setTranscript] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [editRequest, setEditRequest] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [fileQuery, setFileQuery] = useState('')
  const [focus, setFocus] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [busy, setBusy] = useState(false)
  const [applying, setApplying] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const activeRequest = useRef<AbortController | null>(null)
  const newest = useRef<HTMLDivElement>(null)

  useEffect(() => () => activeRequest.current?.abort(), [])
  useEffect(() => {
    if (transcript.length) newest.current?.scrollIntoView({ block: 'nearest' })
  }, [transcript.length])

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    let saved = ''
    try {
      saved = window.sessionStorage.getItem(storageKey) ?? ''
    } catch {}
    const candidate = (pairingCode || saved).trim()
    if (!/^[0-9a-f]{64}$/.test(candidate)) {
      setError('Open the pairing page on this Mac and copy its code.')
      return
    }
    setConnecting(true)
    setError('')
    try {
      await localRequest<{ model: string }>(candidate, '/status')
      const available = await localRequest<{ files: string[] }>(
        candidate,
        '/files',
      )
      setFiles(available.files)
      setKey(candidate)
      setPairingCode('')
      try {
        window.sessionStorage.setItem(storageKey, candidate)
      } catch {}
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connection failed.')
    } finally {
      setConnecting(false)
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const content = (mode === 'chat' ? draft : editRequest).trim()
    if (
      !content ||
      !key ||
      activeRequest.current ||
      applying ||
      (mode === 'code' && !selected.length)
    )
      return
    const controller = new AbortController()
    activeRequest.current = controller
    setBusy(true)
    setError('')
    setNotice('')
    const userMessage = { role: 'user', content } as const
    const history = [...transcript, userMessage]
    try {
      if (mode === 'code') {
        setProposal(null)
        const result = await localRequest<Proposal>(
          key,
          '/propose',
          { request: content, files: selected, focus },
          controller.signal,
        )
        setProposal(result)
      } else {
        setTranscript(history)
        setDraft('')
        const result = await localRequest<{ reply: string }>(
          key,
          '/chat',
          { messages: history.slice(-19) },
          controller.signal,
        )
        setTranscript([
          ...history,
          { role: 'assistant', content: result.reply },
        ])
      }
    } catch (cause) {
      if (mode === 'chat') {
        setTranscript(history.slice(0, -1))
        setDraft(content)
      }
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error ? cause.message : 'Qwen could not answer.',
        )
    } finally {
      activeRequest.current = null
      setBusy(false)
    }
  }

  async function apply() {
    if (!proposal?.id || applying || !key) return
    setApplying(true)
    setError('')
    try {
      const result = await localRequest<{ applied: number }>(key, '/apply', {
        id: proposal.id,
      })
      setNotice(
        `Applied to ${result.applied} ${result.applied === 1 ? 'file' : 'files'} in the local Sightings checkout.`,
      )
      setProposal(null)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not apply the proposed changes.',
      )
    } finally {
      setApplying(false)
    }
  }

  const matches = fileQuery.trim()
    ? files
        .filter((path) =>
          path.toLowerCase().includes(fileQuery.trim().toLowerCase()),
        )
        .slice(0, 30)
    : []
  const pending = busy || applying

  return (
    <section className="mx-auto max-w-5xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-500">
            <Laptop size={22} aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Qwen</h1>
            <p className="text-muted-foreground mt-0.5 font-mono text-xs">
              {model} · Ollama
            </p>
          </div>
        </div>
        <span className="text-muted-foreground border-border/70 flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs">
          <span
            aria-hidden="true"
            className={`size-2 rounded-full ${key ? 'bg-emerald-500' : 'bg-slate-400'}`}
          />
          {key ? 'Connected to this Mac' : 'Mac connection required'}
        </span>
      </header>

      {!key ? (
        <form
          onSubmit={connect}
          className="bg-card space-y-4 rounded-xl border p-5"
        >
          <div className="space-y-1.5">
            <Label htmlFor="qwen-pairing-code">Pairing code</Label>
            <Input
              id="qwen-pairing-code"
              value={pairingCode}
              onChange={(event) => setPairingCode(event.target.value)}
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              className="max-w-md font-mono"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={connecting}>
              {connecting ? 'Connecting…' : 'Connect on this Mac'}
            </Button>
            <Button asChild variant="outline">
              <a href={bridge + '/pair'} target="_blank" rel="noreferrer">
                Get pairing code
              </a>
            </Button>
          </div>
        </form>
      ) : (
        <div className="bg-card overflow-hidden rounded-xl border">
          <nav
            aria-label="Qwen workspace"
            className="flex flex-wrap gap-1 border-b p-2"
          >
            <Button
              variant={mode === 'chat' ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={mode === 'chat'}
              disabled={pending}
              onClick={() => {
                setMode('chat')
                setError('')
                setNotice('')
              }}
            >
              <MessageCircle className="size-4" aria-hidden="true" /> Chat
            </Button>
            <Button
              variant={mode === 'code' ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={mode === 'code'}
              disabled={pending}
              onClick={() => {
                setMode('code')
                setError('')
                setNotice('')
              }}
            >
              <Code2 className="size-4" aria-hidden="true" /> Edit Sightings
              code
            </Button>
          </nav>
          <form onSubmit={send} className="space-y-4 p-4 sm:p-5">
            {mode === 'chat' ? (
              <>
                <div
                  role="log"
                  aria-label="Qwen conversation"
                  className="bg-muted/40 [max-height:55dvh] space-y-3 overflow-y-auto rounded-lg p-4"
                >
                  {transcript.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                      Send a message to Qwen on this Mac.
                    </p>
                  )}
                  {transcript.map((message, index) => (
                    <div
                      key={index}
                      className={`max-w-[95%] rounded-xl px-3 py-2 text-sm sm:max-w-[85%] ${message.role === 'user' ? 'bg-primary/10 ml-auto' : 'bg-background border'}`}
                    >
                      <span className="text-muted-foreground mb-1 block text-xs font-medium">
                        {message.role === 'user' ? 'You' : 'Qwen'}
                      </span>
                      <p className="break-words whitespace-pre-wrap">
                        {message.content}
                      </p>
                    </div>
                  ))}
                  <div ref={newest} />
                </div>
                <Textarea
                  aria-label="Message Qwen"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  maxLength={6000}
                  placeholder="Message Qwen"
                  disabled={busy}
                  onKeyDown={(event) => {
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                />
              </>
            ) : (
              <>
                <p className="text-muted-foreground flex items-center gap-2 text-sm">
                  <FolderGit2 className="size-4 shrink-0" aria-hidden="true" />{' '}
                  Local Sightings edit checkout
                </p>
                <div className="space-y-2">
                  <Label htmlFor="qwen-file-search">Source files</Label>
                  <Input
                    id="qwen-file-search"
                    value={fileQuery}
                    onChange={(event) => setFileQuery(event.target.value)}
                    placeholder="Search by filename or path"
                  />
                  {matches.length > 0 && (
                    <ul
                      aria-label="Matching source files"
                      className="max-h-40 space-y-1 overflow-auto rounded-md border p-2"
                    >
                      {matches.map((path) => (
                        <li key={path}>
                          <button
                            type="button"
                            disabled={
                              selected.includes(path) ||
                              selected.length >= 4 ||
                              pending
                            }
                            className="hover:bg-accent w-full rounded px-2 py-1 text-left font-mono text-xs break-all disabled:opacity-45"
                            onClick={() =>
                              setSelected((previous) => [...previous, path])
                            }
                          >
                            {path}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {fileQuery.trim() && matches.length === 0 && (
                    <p className="text-muted-foreground text-sm">
                      No matching source files.
                    </p>
                  )}
                  {selected.length > 0 && (
                    <ul
                      aria-label="Selected source files"
                      className="flex flex-wrap gap-2"
                    >
                      {selected.map((path) => (
                        <li key={path}>
                          <button
                            type="button"
                            aria-label={`Remove ${path}`}
                            disabled={pending}
                            onClick={() =>
                              setSelected((previous) =>
                                previous.filter((value) => value !== path),
                              )
                            }
                            className="bg-muted rounded-full border px-3 py-1 text-left font-mono text-xs break-all"
                          >
                            {path} ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="qwen-focus">
                    Focus text for large files{' '}
                    <span className="text-muted-foreground">(optional)</span>
                  </Label>
                  <Input
                    id="qwen-focus"
                    value={focus}
                    onChange={(event) => setFocus(event.target.value)}
                    maxLength={160}
                    placeholder="A function name or phrase from the code"
                    disabled={pending}
                  />
                </div>
                <Textarea
                  aria-label="Describe the code change"
                  value={editRequest}
                  onChange={(event) => setEditRequest(event.target.value)}
                  maxLength={4000}
                  placeholder="Describe the code change"
                  disabled={pending}
                />
              </>
            )}
            <div className="flex justify-end gap-2">
              {busy && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => activeRequest.current?.abort()}
                >
                  <Square className="size-4" aria-hidden="true" /> Stop
                </Button>
              )}
              <Button
                type="submit"
                disabled={
                  pending ||
                  (mode === 'chat'
                    ? !draft.trim()
                    : !editRequest.trim() || !selected.length)
                }
              >
                <Send className="size-4" aria-hidden="true" />{' '}
                {busy
                  ? 'Waiting for Qwen…'
                  : mode === 'chat'
                    ? 'Send'
                    : 'Propose changes'}
              </Button>
            </div>
          </form>

          {mode === 'code' && proposal && (
            <section
              className="space-y-3 border-t p-4 sm:p-5"
              aria-label="Proposed code changes"
            >
              <h2 className="text-base font-medium">
                {proposal.patch ? 'Review changes' : 'Qwen’s response'}
              </h2>
              {proposal.summary && (
                <p className="text-muted-foreground text-sm">
                  {proposal.summary}
                </p>
              )}
              {proposal.patch && (
                <>
                  <pre
                    aria-label="Proposed patch"
                    className="bg-muted max-h-80 overflow-auto rounded-md p-3 text-xs"
                  >
                    {proposal.patch}
                  </pre>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={pending}
                      onClick={() => setProposal(null)}
                    >
                      Discard
                    </Button>
                    <Button type="button" disabled={pending} onClick={apply}>
                      {applying ? 'Applying…' : 'Apply to local checkout'}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm"
        >
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="border-destructive/40 bg-destructive/10 rounded-md border p-3 text-sm"
        >
          {error}
        </p>
      )}
    </section>
  )
}
