'use client'

import { useActionState, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Copy, ListChecks, RefreshCw, Search, X } from 'lucide-react'
import {
  handlingLabel,
  matchHarryRules,
  type HarryRule,
} from '@/lib/harry/rules'
import { importHarryRules } from './actions'
import shared from '../routine-calendar/calendar.module.css'
import styles from './rules.module.css'

const updated = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/Denver',
})
const syncRequest =
  'Sync my complete list from your ChatGPT Custom rules settings to my private Sightings Rules tab with save_harry_rules_snapshot. Copy the exact rule text and its saved handling choice, when visible. Only sync an authoritative, complete list of my saved custom rules. If you cannot access that list, tell me so I can import it from Settings. Show me the receipt.'

export function RuleLibrary({
  library,
  loadFailed,
}: {
  library: { syncedAt: string; rules: HarryRule[] } | null
  loadFailed: boolean
}) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [copied, setCopied] = useState(false)
  const [source, setSource] = useState('')
  const [result, importAction, pending] = useActionState(importHarryRules, {
    message: '',
  })
  const matching = matchHarryRules(library?.rules ?? [], query)

  return (
    <section className={shared.calendar} aria-labelledby="harry-rules-title">
      <div className={shared.heading}>
        <div>
          <h1 id="harry-rules-title">Rules</h1>
        </div>
        <div className={shared.syncStatus}>
          <span className={shared.syncLight} data-live={Boolean(library)} />
          <span>
            {library ? (
              <>
                Last updated{' '}
                <time dateTime={library.syncedAt}>
                  {updated.format(new Date(library.syncedAt))} MT
                </time>
              </>
            ) : loadFailed ? (
              'Library unavailable'
            ) : (
              'Awaiting first sync'
            )}
          </span>
          <button
            type="button"
            aria-label="Refresh rules"
            onClick={() => router.refresh()}
          >
            <RefreshCw size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={shared.panel}>
        <div className={styles.searchbar}>
          <label className={styles.search}>
            <Search size={18} aria-hidden="true" />
            <input
              type="search"
              aria-label="Search saved rules"
              placeholder="Search rules"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </label>
          <span className={styles.results} aria-live="polite">
            {library
              ? `${matching.length} of ${library.rules.length} rules`
              : '0 rules'}
          </span>
        </div>
        {matching.length ? (
          <ol className={styles.rules}>
            {matching.map((rule, index) => (
              <li key={`${index}:${rule.text}`}>
                <div>
                  {rule.title && <h2>{rule.title}</h2>}
                  <p>{rule.text}</p>
                </div>
                {rule.handling && (
                  <span className={styles.handling}>
                    {handlingLabel[rule.handling]}
                  </span>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <div className={styles.empty}>
            <span className={shared.setupIcon}>
              <ListChecks size={22} aria-hidden="true" />
            </span>
            <div>
              <h2>
                {loadFailed
                  ? 'Couldn’t load the rule library'
                  : query.trim()
                    ? 'No matching rules'
                    : 'No saved rules in Sightings yet'}
              </h2>
              <p>
                {loadFailed
                  ? 'Refresh to try again.'
                  : query.trim()
                    ? 'Try a different word or phrase.'
                    : 'Ask Harry to sync his saved rules or import the list from ChatGPT’s Custom rules settings.'}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className={styles.tools}>
        <button
          type="button"
          className={styles.toolButton}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(syncRequest)
              setCopied(true)
            } catch {
              window.prompt('Copy this request for Harry', syncRequest)
            }
          }}
        >
          {copied ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <Copy size={15} aria-hidden="true" />
          )}
          {copied ? 'Request copied' : 'Copy sync request'}
        </button>
        <details className={styles.import}>
          <summary className={styles.toolButton}>Import rules</summary>
          <form action={importAction}>
            <label htmlFor="harry-rules-import">Complete rule list</label>
            <p id="harry-rules-import-help">
              Paste one rule per line or a JSON list. This replaces the copy in
              Sightings.
            </p>
            <textarea
              id="harry-rules-import"
              name="rules"
              rows={6}
              required
              aria-describedby="harry-rules-import-help"
              value={source}
              onChange={(event) => setSource(event.currentTarget.value)}
            />
            <button
              className={styles.toolButton}
              type="submit"
              disabled={pending || !source.trim()}
            >
              {pending ? 'Importing…' : 'Save rule list'}
            </button>
            {result.message && (
              <p role={result.error ? 'alert' : 'status'}>{result.message}</p>
            )}
          </form>
        </details>
      </div>
    </section>
  )
}
