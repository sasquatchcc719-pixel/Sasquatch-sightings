import { NextRequest, NextResponse } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { fieldNoteAudioExtension, MAX_FIELD_NOTE_AUDIO_BYTES, MAX_FIELD_NOTE_LENGTH } from '@/lib/job-field-note'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    await requireAnyRole(['admin', 'owner', 'dispatcher', 'tech', 'marketing'])
  } catch {
    return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
  }

  try {
    const length = Number(request.headers.get('content-length') || 0)
    if (length > MAX_FIELD_NOTE_AUDIO_BYTES + 65536) {
      return NextResponse.json({ error: 'Recording is too large' }, { status: 413 })
    }
    const audio = (await request.formData()).get('audio')
    if (!(audio instanceof File) || !audio.size) {
      return NextResponse.json({ error: 'Record a short voice note first' }, { status: 400 })
    }
    if (audio.size > MAX_FIELD_NOTE_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Recording is too large' }, { status: 413 })
    }
    const extension = fieldNoteAudioExtension(audio.type)
    if (!extension) {
      return NextResponse.json({ error: 'Unsupported recording format' }, { status: 415 })
    }
    const apiKey = process.env.OPENAI_API_KEY
    if (!apiKey) {
      return NextResponse.json({ error: 'Dictation is unavailable. Please type your notes.' }, { status: 503 })
    }
    const body = new FormData()
    body.append('file', audio, `field-note.${extension}`)
    body.append('model', 'gpt-transcribe')
    const result = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body,
      signal: AbortSignal.timeout(45000),
      cache: 'no-store',
    })
    if (!result.ok) {
      return NextResponse.json({ error: 'Could not transcribe the recording. Please try again or type your notes.' }, { status: 502 })
    }
    const data = await result.json()
    const transcript = typeof data.text === 'string' ? data.text.trim() : ''
    if (!transcript || transcript.length > MAX_FIELD_NOTE_LENGTH) {
      return NextResponse.json({ error: 'No usable speech was transcribed. Please try again.' }, { status: 422 })
    }
    return NextResponse.json({ transcript })
  } catch {
    return NextResponse.json({ error: 'Dictation failed. Please try again or type your notes.' }, { status: 500 })
  }
}
