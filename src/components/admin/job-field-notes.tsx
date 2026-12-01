'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Mic, Square, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  appendFieldNote,
  fieldNoteAudioExtension,
  MAX_FIELD_NOTE_AUDIO_BYTES,
  MAX_FIELD_NOTE_LENGTH,
} from '@/lib/job-field-note'

type Phase = 'idle' | 'requesting' | 'recording' | 'transcribing'
type Recording = {
  recorder: MediaRecorder
  stream: MediaStream
  chunks: Blob[]
  timer?: ReturnType<typeof setTimeout>
}

function releaseRecording(recording: Recording, discard = false) {
  clearTimeout(recording.timer)
  if (discard) {
    recording.recorder.onstop = null
    recording.recorder.ondataavailable = null
    recording.recorder.onerror = null
    if (recording.recorder.state !== 'inactive') recording.recorder.stop()
  }
  recording.stream.getTracks().forEach((track) => track.stop())
}

export function JobFieldNotes({
  value,
  onChange,
  onBusyChange,
  disabled = false,
}: {
  value: string
  onChange: (value: string) => void
  onBusyChange: (busy: boolean) => void
  disabled?: boolean
}) {
  const id = useId()
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(false)
  const currentPhase = useRef<Phase>('idle')
  const recording = useRef<Recording | null>(null)
  const request = useRef<AbortController | null>(null)
  const latestValue = useRef(value)
  latestValue.current = value

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      request.current?.abort()
      if (recording.current) {
        const current = recording.current
        recording.current = null
        releaseRecording(current, true)
      }
    }
  }, [])

  function changePhase(next: Phase) {
    currentPhase.current = next
    setPhase(next)
    onBusyChange(next !== 'idle')
  }

  async function transcribe(blob: Blob) {
    if (!mounted.current) return
    changePhase('transcribing')
    const controller = new AbortController()
    request.current = controller
    try {
      const ext = fieldNoteAudioExtension(blob.type)
      if (!ext || !blob.size || blob.size > MAX_FIELD_NOTE_AUDIO_BYTES) {
        throw new Error('Recording format or size is unsupported. Try a shorter note or type it.')
      }
      const body = new FormData()
      body.append('audio', blob, `field-note.${ext}`)
      const result = await fetch('/api/admin/job-field-notes/transcribe', {
        method: 'POST',
        body,
        signal: controller.signal,
      })
      const data = await result.json()
      if (!result.ok || typeof data.transcript !== 'string' || !data.transcript.trim()) {
        throw new Error(typeof data.error === 'string' ? data.error : 'No speech was transcribed.')
      }
      if (mounted.current) onChange(appendFieldNote(latestValue.current, data.transcript))
    } catch (err) {
      if (mounted.current && !controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Dictation failed. Type your notes instead.')
      }
    } finally {
      if (request.current === controller) request.current = null
      if (mounted.current) changePhase('idle')
    }
  }

  function stopRecording() {
    const current = recording.current
    if (!current || current.recorder.state === 'inactive') return
    clearTimeout(current.timer)
    changePhase('transcribing')
    current.recorder.stop()
  }

  function cancelRecording() {
    const current = recording.current
    recording.current = null
    if (current) releaseRecording(current, true)
    changePhase('idle')
  }

  async function startRecording() {
    if (disabled || currentPhase.current !== 'idle') return
    setError(null)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is unavailable in this browser. Type your notes or use your keyboard microphone.')
      return
    }
    changePhase('requesting')
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const mimeType = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(
        (type) => MediaRecorder.isTypeSupported(type),
      )
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 })
        : new MediaRecorder(stream)
      const session: Recording = { recorder, stream, chunks: [] }
      recording.current = session
      recorder.ondataavailable = (event) => {
        if (event.data.size) session.chunks.push(event.data)
      }
      recorder.onstop = () => {
        if (recording.current !== session) return
        recording.current = null
        releaseRecording(session)
        const type = recorder.mimeType || session.chunks[0]?.type || mimeType || ''
        void transcribe(new Blob(session.chunks, { type }))
      }
      recorder.onerror = () => {
        if (recording.current !== session) return
        recording.current = null
        releaseRecording(session, true)
        if (mounted.current) {
          setError('Recording interrupted. Your typed notes are still here.')
          changePhase('idle')
        }
      }
      recorder.start()
      changePhase('recording')
      session.timer = setTimeout(stopRecording, 60000)
    } catch {
      if (recording.current) {
        const current = recording.current
        recording.current = null
        releaseRecording(current, true)
      } else {
        stream?.getTracks().forEach((track) => track.stop())
      }
      if (mounted.current) {
        setError('Could not access your microphone. Check permissions or type your notes.')
        changePhase('idle')
      }
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label htmlFor={id}>Original field notes</Label>
      <p className="text-xs text-muted-foreground">
        What was unusual about this job? Describe the work in your own words.
        Record only your own observations; omit customer names, addresses and conversations.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="lg"
          variant={phase === 'recording' ? 'destructive' : 'outline'}
          disabled={disabled || phase === 'requesting' || phase === 'transcribing'}
          onClick={phase === 'recording' ? stopRecording : () => void startRecording()}
        >
          {phase === 'recording' ? <Square /> : phase === 'idle' ? <Mic /> : <Loader2 className="animate-spin" />}
          {phase === 'recording' ? 'Stop & transcribe' : phase === 'requesting' ? 'Opening microphone…' : phase === 'transcribing' ? 'Transcribing…' : 'Record note'}
        </Button>
        {phase === 'recording' && (
          <Button type="button" variant="ghost" onClick={cancelRecording}>Discard recording</Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {phase === 'recording' ? 'Recording — stops and transcribes after 60 seconds.' : 'Up to 60 seconds. Review and edit the transcript before saving or generating.'}
      </p>
      <Textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled || phase !== 'idle'}
        maxLength={MAX_FIELD_NOTE_LENGTH}
        rows={4}
        placeholder="A few observations about the job…"
      />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
