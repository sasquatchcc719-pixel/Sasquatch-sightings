'use client'

import { useCallback, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, MessageCircle, Settings2 } from 'lucide-react'
import { harryChatLink } from '@/lib/harry/routine-calendar'
import styles from './calendar.module.css'

export function HarryChatLink({ ownerId }: { ownerId: string }) {
  const storageKey = `sightings:harry-chat:${ownerId}`
  const [sessionUrl, setSessionUrl] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')

  const getSavedUrl = useCallback(() => {
    try {
      const saved = harryChatLink.safeParse(localStorage.getItem(storageKey))
      return saved.success ? saved.data : ''
    } catch {
      return ''
    }
  }, [storageKey])
  const savedUrl = useSyncExternalStore(
    subscribeToStorage,
    getSavedUrl,
    () => '',
  )
  const url = sessionUrl || savedUrl

  return (
    <div className={styles.chatEntry}>
      {url ? (
        <>
          <a
            className={styles.chatButton}
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle size={15} aria-hidden="true" /> Chat with Harry{' '}
            <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <button
            type="button"
            className={styles.chatButton}
            aria-label="Change Harry’s chat link"
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            <Settings2 size={15} aria-hidden="true" />
          </button>
        </>
      ) : (
        <button
          type="button"
          className={styles.chatButton}
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
        >
          <MessageCircle size={15} aria-hidden="true" /> Chat with Harry
        </button>
      )}
      {editing && (
        <form
          className={styles.chatSettings}
          onSubmit={(event) => {
            event.preventDefault()
            const submitted = new FormData(event.currentTarget).get('chat-link')
            const parsed = harryChatLink.safeParse(
              String(submitted ?? '').trim(),
            )
            if (!parsed.success || new URL(parsed.data).pathname === '/') {
              setError('Paste the URL of Harry’s conversation in ChatGPT.')
              return
            }
            try {
              localStorage.setItem(storageKey, parsed.data)
            } catch {
              /* Keep the link for this visit. */
            }
            setSessionUrl(parsed.data)
            setError('')
            setEditing(false)
          }}
        >
          <label htmlFor="harry-chat-link">
            Harry’s ChatGPT conversation link
          </label>
          <input
            id="harry-chat-link"
            name="chat-link"
            type="url"
            required
            defaultValue={url}
          />
          <p>
            Save the link in this browser to open the same conversation from
            your calendar.
          </p>
          {error && <p role="alert">{error}</p>}
          <div>
            <button className={styles.chatButton} type="submit">
              Save link
            </button>
            <a
              className={styles.chatButton}
              href="https://chatgpt.com/"
              target="_blank"
              rel="noreferrer"
            >
              Open ChatGPT <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          </div>
        </form>
      )}
    </div>
  )
}

function subscribeToStorage(listener: () => void) {
  window.addEventListener('storage', listener)
  return () => window.removeEventListener('storage', listener)
}
