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
  expect(result.current.ready).toHaveLength(1)
  expect(result.current.matches).toHaveLength(1)
})

it('offers missing work once and flags saved variants on the selected visit', () => {
  const saved = {
    restoration_catalog_code: 'ESRV',
    quantity: 1,
    map_room_ids: null,
  }
  const fee = {
    ...line,
    conceptCode: 'ESRVD',
    code: 'ESRVD',
    unit: 'EA',
    label: 'Emergency service call',
    quantity: 1,
    variantCodes: ['ESRVD', 'ESRV'],
  }
  const { result, rerender } = renderHook((v) => useVisitDictation(v), {
    initialProps: { ...mitigation, ops_appointment_line_items: [saved] },
  })
  act(() => result.current.scanned({ ...scan, lines: [fee, line, line] }))
  expect(result.current.ready.map((l) => l.code)).toEqual(['BASE'])
  expect(result.current.matches.map((m) => m.saved)).toEqual([[saved], []])
  expect(result.current.draft.note).toContain('Removed baseboard.')
  act(() => result.current.removeLines(result.current.ready))
  expect(result.current.ready).toEqual([])
  rerender({ ...monitor, ops_appointment_line_items: [] })
  act(() => result.current.scanned({ lines: [fee], unmatched: [] }))
  expect(result.current.ready.map((l) => l.code)).toEqual(['ESRVD'])
  rerender({ ...monitor, ops_appointment_line_items: [saved] })
  expect(result.current.ready).toEqual([])
  expect(result.current.matches).toHaveLength(1)
})

it('keeps measured work separate until the user chooses to review an additional line', () => {
  const visit = {
    ...mitigation,
    ops_appointment_line_items: [
      {
        restoration_catalog_code: 'BASE',
        quantity: 14,
        map_room_ids: ['bedroom'],
      },
    ],
  }
  const { result } = renderHook(() => useVisitDictation(visit))
  act(() => result.current.scanned(scan))
  expect(result.current.ready).toEqual([])
  expect(result.current.matches[0].saved[0].map_room_ids).toEqual(['bedroom'])
  act(() => result.current.reviewSeparately(result.current.matches[0].line))
  expect(result.current.ready[0].quantity).toBe(8)
  expect(result.current.matches).toEqual([])
  expect(visit.ops_appointment_line_items[0].quantity).toBe(14)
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
  act(() =>
    result.current.scanned({
      ...scan,
      lines: [{ ...line, conceptCode: 'PAD', code: 'PAD' }],
    }),
  )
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

it('compares scanned fans with units on the selected day and ignores later additions', () => {
  const visit = { ...mitigation, appointment_date: '2026-12-30' }
  const placements = ['30', '30', '31'].map(day => ({
    catalog_code: 'DRY', placed_on: '2026-12-' + day, removed_on: null,
  }))
  const { result } = renderHook(() => useVisitDictation(visit, placements))
  act(() => result.current.scanned({ lines: [{
    ...line, code: 'DRY', conceptCode: 'DRY', daily: true, quantity: 2,
  }], unmatched: [] }))
  expect(result.current.ready).toEqual([])
  expect(result.current.matches[0].saved).toMatchObject([{ quantity: 2 }])
})
