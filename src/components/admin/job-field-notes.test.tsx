import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JobFieldNotes } from './job-field-notes'

const mediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  if (mediaDevices) Object.defineProperty(navigator, 'mediaDevices', mediaDevices)
  else Reflect.deleteProperty(navigator, 'mediaDevices')
})

function Notes() {
  const [value, setValue] = useState('Cleaned five rooms.')
  const [busy, setBusy] = useState(false)
  return (
    <>
      <JobFieldNotes value={value} onChange={setValue} onBusyChange={setBusy} />
      <button disabled={busy}>Save draft</button>
    </>
  )
}

describe('editable job field notes', () => {
  it('keeps typed notes usable when microphone access is unavailable', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    render(<Notes />)
    fireEvent.click(screen.getByRole('button', { name: 'Record note' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Microphone recording is unavailable')
    fireEvent.change(screen.getByRole('textbox', { name: 'Original field notes' }), { target: { value: 'Typed observation' } })
    expect(screen.getByRole('textbox', { name: 'Original field notes' })).toHaveValue('Typed observation')
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled()
  })

  it('stops the microphone and appends the transcript without publishing', async () => {
    const stopTrack = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) },
    })
    class Recorder {
      static isTypeSupported(type: string) { return type === 'audio/mp4' }
      state = 'inactive'
      mimeType = 'audio/mp4'
      ondataavailable: ((event: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      onerror: (() => void) | null = null
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['fixture'], { type: 'audio/mp4' }) })
        this.onstop?.()
      }
    }
    vi.stubGlobal('MediaRecorder', Recorder)
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: true,
      json: async () => ({ transcript: 'Two passes on the stairs.' }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<Notes />)
    fireEvent.click(screen.getByRole('button', { name: 'Record note' }))
    const stop = await screen.findByRole('button', { name: 'Stop & transcribe' })
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled()
    fireEvent.click(stop)
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Original field notes' })).toHaveValue('Cleaned five rooms.\nTwo passes on the stairs.'))
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/admin/job-field-notes/transcribe')
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled()
  })
})
