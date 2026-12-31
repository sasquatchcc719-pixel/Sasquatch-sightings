// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useVisitDictation } from './use-visit-dictation'

const mitigation = { id: 'm', restoration_visit_note: 'Initial inspection.' }
const monitor = { id: 'v', restoration_visit_note: 'Checked meter.' }
const line = {
  conceptCode: 'BASE',
  label: 'Baseboard',
  code: 'BASE',
  unit: 'LF',
  quantity: 8,
  unitPrice: 1,
  daily: false,
  days: null,
  confidence: 'high' as const,
  heard: 'base',
}
const scan = { lines: [line], unmatched: [], visitNote: ['Removed baseboard.'] }

it('appends once, keeps saved notes and clears only the scanned text', () => {
  const { result } = renderHook(() => useVisitDictation(mitigation))
  act(() =>
    result.current.change({
      transcript: 'base',
      noteTranscript: 'extra detail',
    }),
  )
  act(() => result.current.scanned(scan))
  expect(result.current.draft.transcript).toBe('')
  expect(result.current.draft.noteTranscript).toBe('extra detail')
  expect(result.current.draft.note).toBe(
    'Initial inspection.\n\nRemoved baseboard.',
  )
  act(() => result.current.change({ transcript: 'base again' }))
  act(() => result.current.scanned(scan))
  expect(result.current.draft.note).toBe(
    'Initial inspection.\n\nRemoved baseboard.',
  )
  expect(result.current.draft.proposed).toHaveLength(2)
})

it('routes delayed results to their visit and preserves typing and edits during requests', () => {
  const { result, rerender } = renderHook((v) => useVisitDictation(v), {
    initialProps: mitigation,
  })
  act(() =>
    result.current.change({ transcript: 'base', note: 'Manually edited.' }),
  )
  const pending = result.current
  act(() =>
    result.current.change({
      transcript: 'pad',
      note: 'Manually edited. More.',
    }),
  )
  rerender(monitor)
  act(() => result.current.change({ note: 'Other visit draft.' }))
  act(() => pending.scanned(scan))
  expect(result.current.draft.note).toBe('Other visit draft.')
  expect(result.current.draft.proposed).toHaveLength(0)
  rerender(mitigation)
  expect(result.current.draft.transcript).toBe('pad')
  expect(result.current.draft.note).toBe(
    'Manually edited. More.\n\nRemoved baseboard.',
  )
  act(() => pending.saved())
  expect(result.current.draft.note).toContain('More.')
  act(() => result.current.written('Recheck tomorrow.'))
  expect(result.current.draft.note).toContain(
    'Removed baseboard.\n\nRecheck tomorrow.',
  )
})

it('retains unmatched-only dictation for correction and keeps billing out of the note', () => {
  const { result } = renderHook(() => useVisitDictation(mitigation))
  act(() => result.current.change({ transcript: 'unknown' }))
  act(() =>
    result.current.scanned({
      lines: [],
      unmatched: ['unknown'],
      visitNote: [],
    }),
  )
  expect(result.current.draft.transcript).toBe('unknown')
  act(() => result.current.scanned({ ...scan, visitNote: [] }))
  expect(result.current.draft.note).toBeUndefined()
  expect(result.current.draft.transcript).toBe('')
})

it('keeps manual text intact and does not repeat a note-only scan after an unpunctuated edit', () => {
  const { result } = renderHook(() => useVisitDictation(mitigation))
  const observation = {
    lines: [],
    unmatched: [],
    visitNote: ['Closet still wet.'],
  }
  act(() =>
    result.current.change({
      note: 'Handwritten detail',
      transcript: 'wet closet',
    }),
  )
  act(() => result.current.scanned(observation))
  act(() => result.current.scanned(observation))
  expect(result.current.draft.note).toBe(
    'Handwritten detail\n\nCloset still wet.',
  )
  expect(result.current.draft.transcript).toBe('')
  expect(result.current.draft.proposed).toEqual([])
})

it('adding items keeps new dictation and an unsaved note until the explicit save succeeds', () => {
  const { result } = renderHook(() => useVisitDictation(mitigation))
  act(() => result.current.scanned(scan))
  const first = result.current.draft.proposed[0]
  act(() => result.current.scanned(scan))
  act(() => result.current.change({ transcript: 'another item' }))
  act(() => result.current.removeLines([first]))
  expect(result.current.draft.proposed).toHaveLength(1)
  act(() => result.current.removeLines(result.current.draft.proposed))
  expect(result.current.draft.proposed).toEqual([])
  expect(result.current.draft.transcript).toBe('another item')
  expect(result.current.draft.note).toContain('Removed baseboard.')
  act(() => result.current.saved())
  expect(result.current.draft.note).toBeUndefined()
})
