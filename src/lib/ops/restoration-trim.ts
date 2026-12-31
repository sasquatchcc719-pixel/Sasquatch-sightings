const numbers = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
]

// Only a standalone casing request can skip the general scan. Corrections,
// demolition, other work and richer field notes need the full transcript.
export function trimRequest(transcript: string) {
  const text = transcript
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/(\d)['′’]/g, '$1 ft ')
    .replace(/[\s,-]+/g, ' ')
    .trim()
    .split(' ')
    .map((word) =>
      numbers.includes(word) ? String(numbers.indexOf(word)) : word,
    )
    .join(' ')
  if (!/\b(?:casings?|trim)\b/.test(text)) return null
  const completed = /\b(?:took out|pulled|removed|detached)\b/.test(text)
  if (!completed && !/\b(?:detach|casings?)\b/.test(text)) return null

  const rooms =
    text.match(
      /\b(?:bedroom|bathroom|hallway|kitchen|closet|living room)\b/g,
    ) ?? []
  if (rooms.length > 1) return null
  const words = text.replace(rooms[0] ?? '', '').replace(/\s+/g, ' ')
  const remaining = words
    .replace(/\btotal\b/g, ' ')
    .replace(
      /\b(?:please|add|we|i|took out|pulled|off|removed|detach(?:ed)?|from|at|the|to|in|of|like|each|door|window|legs?|pieces?|casings?|trim|x)\b/g,
      ' ',
    )
    .trim()
    .replace(/\s+/g, ' ')
  // A leg count alone is not a length. Repeated counts ("two casings,
  // two legs, 2 7-foot pieces") describe the same pieces only once.
  const match = remaining.match(
    /^((?:\d+ )*)(\d+(?:\.\d+)?)\s*(?:linear )?(?:foot|feet|ft|lf)$/,
  )
  if (!match && !/^\d*$/.test(remaining)) return null
  const counts = new Set(
    match?.[1].trim().split(' ').filter(Boolean).map(Number),
  )
  if (counts.size > 1 || counts.has(0)) return null
  const total =
    /\btotal\b/.test(text) ||
    (/\b(?:lf|linear feet)\b/.test(text) && !/\beach\b/.test(text))
  const count = total ? 1 : (counts.values().next().value ?? 1)
  const quantity = match
    ? Math.round(count * Number(match[2]) * 100) / 100
    : null
  const opening = text.match(/\b(door|window)\b/)?.[0]
  const trim = /\bcasings?\b/.test(text) ? 'casing' : 'trim'
  const material = [rooms[0], opening, trim].filter(Boolean).join(' ')
  const length = quantity ? ' ' + quantity + ' LF of' : ''
  return {
    quantity,
    visitNote: completed ? ['Detached' + length + ' ' + material + '.'] : [],
  }
}
