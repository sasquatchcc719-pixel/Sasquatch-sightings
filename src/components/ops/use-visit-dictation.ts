import { useState } from 'react'
import type { ParsedLine } from '@/lib/ops/restoration-line-entry'
import type { RoomSelection } from '@/lib/ops/restoration-map-quantity'

type Visit = { id: string; restoration_visit_note: string | null }
type WorkLine = ParsedLine & RoomSelection & { key: string }
type Draft = {
  transcript: string
  proposed: WorkLine[]
  unmatched: string[]
  noteTranscript: string
  note?: string
  feedback?: string
}
const empty: Draft = {
  transcript: '',
  proposed: [],
  unmatched: [],
  noteTranscript: '',
}

function appendNote(current: string, additions: string[]) {
  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  const existing = new Set([
    ...current.split(/\n+/).map(normalize),
    ...current.split(/\n+|(?<=[.!?])\s+/).map(normalize),
  ])
  const fresh = additions.filter((text) => {
    const key = normalize(text)
    if (!key || existing.has(key) || normalize(current) === key) return false
    existing.add(key)
    return true
  })
  return fresh.length
    ? [current, fresh.join(' ')].filter(Boolean).join('\n\n')
    : current
}

// Each callback captures the originating visit, but merges with its latest
// draft. A slow scan must never replace edits or follow the user to another day.
export function useVisitDictation(visit: Visit | null) {
  const [byVisit, setByVisit] = useState<Record<string, Draft>>({})
  const draft = visit ? (byVisit[visit.id] ?? empty) : empty
  const savedNote = visit?.restoration_visit_note ?? ''

  function change(
    patch: Partial<Draft> | ((current: Draft) => Partial<Draft>),
  ) {
    if (!visit) return
    setByVisit((all) => {
      const current = all[visit.id] ?? empty
      const fields = typeof patch === 'function' ? patch(current) : patch
      return { ...all, [visit.id]: { ...current, ...fields } }
    })
  }

  function scanned({
    lines = [],
    unmatched = [],
    visitNote = [],
  }: {
    lines: ParsedLine[]
    unmatched: string[]
    visitNote?: string[]
  }) {
    const proposals = lines.map((line) => ({
      ...line,
      key: crypto.randomUUID(),
    }))
    change((current) => {
      const existing = current.note ?? savedNote
      const note = appendNote(existing, visitNote)
      const useful = lines.length || visitNote.length
      return {
        transcript:
          useful && draft.transcript === current.transcript
            ? ''
            : current.transcript,
        proposed: [...current.proposed, ...proposals],
        unmatched,
        note: note === existing ? current.note : note,
        feedback:
          note !== existing
            ? 'Added to today’s note draft.'
            : !useful
              ? 'No work or note found. Edit the text and try again.'
              : visitNote.length
                ? 'Already in today’s note.'
                : undefined,
      }
    })
  }

  function written(text: string) {
    change((current) => ({
      note: appendNote(current.note ?? savedNote, [text]),
      noteTranscript:
        current.noteTranscript === draft.noteTranscript
          ? ''
          : current.noteTranscript,
      feedback: undefined,
    }))
  }

  function saved() {
    change((current) =>
      current.note === draft.note
        ? { note: undefined, feedback: undefined }
        : {},
    )
  }

  function removeLines(lines: WorkLine[]) {
    const keys = new Set(lines.map((line) => line.key))
    change((current) => ({
      proposed: current.proposed.filter((line) => !keys.has(line.key)),
    }))
  }

  return { draft, change, scanned, written, saved, removeLines }
}
