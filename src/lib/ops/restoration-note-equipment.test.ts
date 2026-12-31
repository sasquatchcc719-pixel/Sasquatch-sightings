import { describe, expect, it } from 'vitest'
import { equipmentCountEdit, equipmentLeftRunning } from './restoration-note-equipment'

const firstDay = '2026-12-30'
const monitorDay = '2026-12-31'
const laterDay = '2027-01-02'
const placements = [
  ...Array.from({ length: 7 }, (_, index) => ({
    catalog_code: index % 2 ? 'DRY+' : 'DRY',
    placed_on: firstDay,
    removed_on: index < 3 ? monitorDay : null,
  })),
  { catalog_code: 'DHM>>', placed_on: firstDay, removed_on: laterDay },
  { catalog_code: 'NAFAN', placed_on: laterDay, removed_on: null },
]
const tally = '4 air movers and 1 dehumidifier'

describe('visit-note equipment tally', () => {
  it('counts what was left running by the end of each visit day', () => {
    expect(equipmentLeftRunning(placements, firstDay)).toBe('7 air movers and 1 dehumidifier')
    expect(equipmentLeftRunning(placements, monitorDay)).toBe(tally)
    expect(equipmentLeftRunning(placements, laterDay)).toBe('4 air movers and 1 air scrubber')
    expect(equipmentLeftRunning(placements, '2026-12-29')).toBe('')
  })

  it('fixes the remaining count in the reported draft and preserves the pull and reading details', () => {
    const note = 'Drywall measured 40%. Three fans were pulled, with 7 air movers and 1 dehumidifier left running for continued monitoring.'
    expect(equipmentCountEdit(note, tally)).toEqual({
      text: note.replace('7 air movers', '4 air movers'),
      updatesCount: true,
    })
    expect(equipmentCountEdit(note.replace('7 air movers', '4 air movers'), tally)).toBeNull()
  })

  it('offers a count for a new draft and replaces that line after equipment is pulled', () => {
    const first = equipmentCountEdit('Three fans were pulled.', tally)
    expect(first).toEqual({
      text: 'Three fans were pulled.\n\nEquipment left running: 4 air movers and 1 dehumidifier.',
      updatesCount: false,
    })
    expect(equipmentCountEdit(first!.text, '')).toEqual({
      text: 'Three fans were pulled.\n\nEquipment left running: none.',
      updatesCount: true,
    })
  })

  it('avoids replacing room-specific and ambiguous count language', () => {
    expect(equipmentCountEdit('Insulation was wet, with 2 air movers left running.', tally)).toBeNull()
    expect(equipmentCountEdit('Three fans were pulled, with 2 fans left running in the bedroom.', tally)).toBeNull()
  })
})
