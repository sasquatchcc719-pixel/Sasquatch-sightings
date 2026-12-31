const equipmentNames: Record<string, string> = {
  DRY: 'air mover',
  'DRY+': 'air mover',
  'DRY++': 'air mover',
  'DHM>': 'dehumidifier',
  'DHM>>': 'dehumidifier',
  NAFAN: 'air scrubber',
}

type Placement = {
  catalog_code: string
  placed_on: string
  removed_on: string | null
}

/** Use end-of-day placements, including units that still have no map position. */
export function equipmentLeftRunning(placements: Placement[], visitDate: string) {
  const counts = new Map<string, number>()
  for (const { catalog_code, placed_on, removed_on } of placements) {
    if (placed_on > visitDate || (removed_on && removed_on <= visitDate)) continue
    const name = equipmentNames[catalog_code] ?? catalog_code
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return new Intl.ListFormat('en-US').format(
    [...counts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => `${count} ${name}${count === 1 ? '' : 's'}`),
  )
}

// Update the line this control inserts, or a clearly bounded count after
// “pulled, with” from a previously drafted note. Leave other prose for manual review.
const summaryLine = /^Equipment left running: [^.\n]+\.$/gm
const unitCount = String.raw`\d+ (?:air movers?|fans?|dehumidifiers?|air scrubbers?)`
const remainingCount = new RegExp(
  String.raw`(\bpulled, with )(${unitCount}(?:(?:, and |, | and )${unitCount})*|no equipment)(?= left running(?: for continued monitoring)?[.!?](?:\s|$))`,
  'gi',
)

export function equipmentCountEdit(note: string, tally: string) {
  const line = `Equipment left running: ${tally || 'none'}.`
  const summaries = [...note.matchAll(summaryLine)]
  const clauses = [...note.matchAll(remainingCount)]
  if (summaries.length + clauses.length > 1) return null
  if (summaries.length === 1) {
    const text = note.replace(summaryLine, line)
    return text === note ? null : { text, updatesCount: true }
  }
  if (clauses.length === 1) {
    const text = note.replace(remainingCount, (_whole, prefix: string) => `${prefix}${tally || 'no equipment'}`)
    return text === note ? null : { text, updatesCount: true }
  }
  if (/\bleft running\b|\bequipment remain/i.test(note)) return null
  return { text: [note.trimEnd(), line].filter(Boolean).join('\n\n'), updatesCount: false }
}
