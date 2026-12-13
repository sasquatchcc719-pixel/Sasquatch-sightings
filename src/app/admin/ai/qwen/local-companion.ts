export const qwenPairingPage = 'http://127.0.0.1:11435/pair'
const endpoint = '/api/admin/ai/qwen'
const encoder = new TextEncoder()

type LocalRoute = '/status' | '/files' | '/chat' | '/propose' | '/apply'
export type LocalCompanion = {
  request: <T>(
    route: LocalRoute,
    body?: object,
    signal?: AbortSignal,
  ) => Promise<T>
}

function toBase64(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

async function requestRelay<T>(body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal,
  })
  const result = await response.json()
  if (!response.ok)
    throw new Error(result.error || 'The Qwen connection failed.')
  return result as T
}

function wait(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason)
      return
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, 1200)
    function abort() {
      window.clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

export async function connectLocalCompanion(
  code: string,
): Promise<LocalCompanion> {
  if (!/^[0-9a-f]{64}$/.test(code))
    throw new Error(
      'Copy the pairing code from Ollama’s local Sightings companion.',
    )
  const derived = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode('sightings-qwen-relay-v1:' + code),
  )
  const key = await crypto.subtle.importKey('raw', derived, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ])

  return {
    async request<T>(route: LocalRoute, body?: object, signal?: AbortSignal) {
      const id = crypto.randomUUID()
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const payload = await crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: encoder.encode('request:' + id),
        },
        key,
        encoder.encode(JSON.stringify({ route, body })),
      )
      const combined = new Uint8Array(12 + payload.byteLength)
      combined.set(iv)
      combined.set(new Uint8Array(payload), 12)
      let queued = false
      try {
        await requestRelay(
          { action: 'queue', id, ciphertext: toBase64(combined) },
          signal,
        )
        queued = true
        for (let attempts = 0; attempts < 185; attempts++) {
          await wait(signal)
          const result = await requestRelay<{
            state: string
            ciphertext?: string
          }>({ action: 'read', id }, signal)
          if (result.state === 'cancelled')
            throw new Error('The Qwen request was cancelled.')
          if (result.state !== 'done' || !result.ciphertext) continue
          const response = Uint8Array.from(atob(result.ciphertext), (char) =>
            char.charCodeAt(0),
          )
          let message: { error?: string; data?: T }
          try {
            const decoded = await crypto.subtle.decrypt(
              {
                name: 'AES-GCM',
                iv: response.subarray(0, 12),
                additionalData: encoder.encode('response:' + id),
              },
              key,
              response.subarray(12),
            )
            message = JSON.parse(new TextDecoder().decode(decoded))
          } catch {
            throw new Error(
              'That pairing code does not match the code on this Mac.',
            )
          }
          if (message.error) throw new Error(message.error)
          return message.data as T
        }
        throw new Error('Qwen took too long to reply.')
      } finally {
        if (queued && signal?.aborted) {
          void requestRelay({ action: 'cancel', id }).catch(() => {})
        }
      }
    },
  }
}
