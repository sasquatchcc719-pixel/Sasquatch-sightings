const companionOrigin = 'http://127.0.0.1:11435'
const readyMessage = 'sightings-qwen-ready'

type LocalRoute = '/files' | '/chat' | '/propose' | '/apply'

export type LocalCompanion = {
  close: () => void
  request: <T>(
    route: LocalRoute,
    body?: object,
    signal?: AbortSignal,
  ) => Promise<T>
}

type Pending = {
  resolve: (data: unknown) => void
  reject: (error: Error) => void
}

export function connectLocalCompanion({
  onWaiting,
  onDisconnected,
  signal,
}: {
  onWaiting: () => void
  onDisconnected: () => void
  signal: AbortSignal
}): Promise<LocalCompanion> {
  // Open synchronously in the click handler so the browser treats this as
  // a user-initiated window. Keep the opener for the origin-checked channel.
  const popup = window.open(
    companionOrigin + '/connect',
    '_blank',
    'popup,width=480,height=360',
  )
  if (!popup)
    return Promise.reject(
      new Error(
        'The connection window was blocked. Allow the Sightings pop-up and try again.',
      ),
    )

  const channel = new MessageChannel()
  const port = channel.port1
  const pending = new Map<number, Pending>()
  let established = false
  let transferred = false
  let closed = false
  let nextId = 0

  return new Promise((resolve, reject) => {
    const close = () => {
      if (closed) return
      closed = true
      window.removeEventListener('message', onReady)
      signal.removeEventListener('abort', close)
      window.clearInterval(monitor)
      window.clearTimeout(timeout)
      port.close()
      if (!transferred) channel.port2.close()
      popup.close()
      const error = new Error('The local Qwen connection window closed.')
      for (const request of pending.values()) request.reject(error)
      pending.clear()
      if (established) onDisconnected()
      else reject(error)
    }

    const onReady = (event: MessageEvent) => {
      if (
        transferred ||
        event.origin !== companionOrigin ||
        event.source !== popup ||
        event.data?.type !== readyMessage
      )
        return
      transferred = true
      window.removeEventListener('message', onReady)
      window.clearTimeout(timeout)
      popup.postMessage({ type: 'sightings-qwen-connect' }, companionOrigin, [
        channel.port2,
      ])
      onWaiting()
    }

    function request<T>(
      route: LocalRoute,
      body?: object,
      abortSignal?: AbortSignal,
    ) {
      if (closed)
        return Promise.reject(new Error('Reconnect to Qwen on this Mac.'))
      if (abortSignal?.aborted) return Promise.reject(abortSignal.reason)
      const id = ++nextId
      return new Promise<T>((done, fail) => {
        const cleanup = () => abortSignal?.removeEventListener('abort', abort)
        const abort = () => {
          pending.delete(id)
          port.postMessage({ type: 'cancel', id })
          cleanup()
          fail(abortSignal?.reason)
        }
        pending.set(id, {
          resolve: (data) => {
            cleanup()
            done(data as T)
          },
          reject: (error) => {
            cleanup()
            fail(error)
          },
        })
        abortSignal?.addEventListener('abort', abort, { once: true })
        port.postMessage({ type: 'request', id, route, body })
      })
    }

    port.onmessage = ({ data }) => {
      if (closed) return
      if (data?.type === 'closed') {
        close()
        return
      }
      if (data?.type === 'connected' && !established) {
        established = true
        resolve({ request, close })
        return
      }
      if (!established || data?.type !== 'result') return
      const pendingRequest = pending.get(data.id)
      if (!pendingRequest) return
      pending.delete(data.id)
      if (typeof data.error === 'string')
        pendingRequest.reject(new Error(data.error))
      else pendingRequest.resolve(data.result)
    }
    window.addEventListener('message', onReady)
    signal.addEventListener('abort', close, { once: true })
    const monitor = window.setInterval(() => {
      if (popup.closed) close()
    }, 400)
    const timeout = window.setTimeout(() => {
      reject(
        new Error(
          'The local companion did not open on this Mac. Check that it is running, then try again.',
        ),
      )
      close()
    }, 8000)
  })
}
