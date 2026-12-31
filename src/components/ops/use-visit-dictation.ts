import { useState } from 'react'
import type { ParsedLine } from '@/lib/ops/restoration-line-entry'
import type { RoomSelection } from '@/lib/ops/restoration-map-quantity'

type SavedLine = RoomSelection & {
  restoration_catalog_code: string | null
  quantity: number
}
type Visit = {
  id: string
  restoration_visit_note: string | null
  appointment_date?: string
  ops_appointment_line_items?: SavedLine[]
}
type WorkLine = ParsedLine & RoomSelection & { key: string; separate?: boolean }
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

function sameRequest(a: WorkLine, b: WorkLine) {
  return (
    a.conceptCode === b.conceptCode &&
    a.quantity === b.quantity &&
    a.heard === b.heard &&
    a.days === b.days
  )
}

// Recheck on every visit refresh, including manual additions between Scan and
// Add all. A different quantity or room may be intentional, so keep it for review.
function compareWork(lines: WorkLine[], existing: SavedLine[]) {
  const ready: WorkLine[] = []
  const matches: { line: WorkLine; saved: SavedLine[] }[] = []
  const pending = new Set<string>()
  for (const line of lines) {
    const codes = line.variantCodes ?? [line.code, line.conceptCode]
    const saved = existing.filter(
      (item) =>
        item.restoration_catalog_code &&
        codes.includes(item.restoration_catalog_code),
    )
    if (!line.separate && (saved.length || pending.has(line.conceptCode))) {
      matches.push({ line, saved })
    } else {
      pending.add(line.conceptCode)
      ready.push(line)
    }
  }
  return { ready, matches }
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
export function useVisitDictation(
  visit: Visit | null,
  equipment: { catalog_code: string; placed_on: string; removed_on: string | null }[] = [],
) {
  const [byVisit, setByVisit] = useState<Record<string, Draft>>({})
  const draft = visit ? (byVisit[visit.id] ?? empty) : empty
  const savedNote = visit?.restoration_visit_note ?? ''
  // Count physical units, never billed unit-days. Include placements made
  // this day even if already pulled, and equipment carried into this visit.
  const counts = new Map<string, number>()
  const day = visit?.appointment_date
  for (const { catalog_code, placed_on, removed_on } of equipment) {
    if (!day || placed_on > day || (removed_on && removed_on < day)) continue
    counts.set(catalog_code, (counts.get(catalog_code) ?? 0) + 1)
  }
  const { ready, matches } = compareWork(draft.proposed, [
    ...(visit?.ops_appointment_line_items ?? []),
    ...Array.from(counts, ([restoration_catalog_code, quantity]) => ({
      restoration_catalog_code, quantity,
    })),
  ])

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

  function scanned(
    {
      lines = [],
      unmatched = [],
      visitNote = [],
    }: {
      lines: ParsedLine[]
      unmatched: string[]
      visitNote?: string[]
    },
    refreshed = visit,
  ) {
    const proposals = lines.map((line) => ({
      ...line,
      key: crypto.randomUUID(),
    }))
    change((current) => {
      const existing = current.note ?? refreshed?.restoration_visit_note ?? ''
      const note = appendNote(existing, visitNote)
      const useful = lines.length || visitNote.length
      return {
        transcript:
          useful && draft.transcript === current.transcript
            ? ''
            : current.transcript,
        // Keep different room descriptions and quantities available for review.
        proposed: [
          ...current.proposed,
          ...proposals.filter(
            (next) => !matches.some(({ line }) => sameRequest(line, next)),
          ),
        ],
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
    // Dismissing or adding a pending suggestion must not promote a repeat.
    for (const { line, saved } of matches) {
      if (
        !saved.length &&
        ready.some((item) => keys.has(item.key) && sameRequest(item, line))
      ) {
        keys.add(line.key)
      }
    }
    change((current) => ({
      proposed: current.proposed.filter((line) => !keys.has(line.key)),
    }))
  }

  function reviewSeparately(line: WorkLine) {
    change((current) => ({
      proposed: current.proposed.map((item) =>
        item.key === line.key ? { ...item, separate: true } : item,
      ),
    }))
  }

  return {
    draft,
    ready,
    matches,
    change,
    scanned,
    written,
    saved,
    removeLines,
    reviewSeparately,
  }
}
