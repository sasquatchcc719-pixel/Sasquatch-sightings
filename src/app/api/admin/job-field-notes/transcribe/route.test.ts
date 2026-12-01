// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from './route'
import { requireAnyRole } from '@/lib/auth'
import { MAX_FIELD_NOTE_AUDIO_BYTES } from '@/lib/job-field-note'

vi.mock('@/lib/auth', () => ({ requireAnyRole: vi.fn() }))

function recording(type = 'audio/mp4', bytes = 4) {
  const body = new FormData()
  body.append('audio', new File([new Uint8Array(bytes)], 'voice.m4a', { type }))
  return new NextRequest('https://sightings.sasquatchcarpet.com/api/admin/job-field-notes/transcribe', { method: 'POST', body })
}

beforeEach(() => {
  vi.mocked(requireAnyRole).mockReset()
  vi.mocked(requireAnyRole).mockResolvedValue({ id: 'staff', email: 'staff@example.test', role: 'tech', staff: null })
  vi.stubEnv('OPENAI_API_KEY', 'fixture-not-real')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('field note transcription', () => {
  it('rejects non-staff before forwarding audio', async () => {
    vi.mocked(requireAnyRole).mockRejectedValue(new Error('Denied'))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await POST(recording())).status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects unsupported audio and over-limit recordings before calling the provider', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect((await POST(recording('text/html'))).status).toBe(415)
    expect((await POST(recording('audio/mp4', MAX_FIELD_NOTE_AUDIO_BYTES + 1))).status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns editable transcript only and uses the correct audio format', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = init.body as FormData
      expect(body.get('model')).toBe('gpt-transcribe')
      expect((body.get('file') as File).name).toBe('field-note.m4a')
      return Response.json({ text: 'Two passes on stairs.' })
    })
    vi.stubGlobal('fetch', fetchMock)
    const response = await POST(recording())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ transcript: 'Two passes on stairs.' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
