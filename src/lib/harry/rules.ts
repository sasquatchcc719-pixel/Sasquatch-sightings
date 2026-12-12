import { z } from 'zod'

export const harryRulesPath = '/admin/ai/harry/rules'

const rule = z.strictObject({
  title: z.string().trim().min(1).max(160).optional(),
  text: z.string().trim().min(1).max(12000),
  handling: z
    .enum(['without_asking', 'when_asked', 'ask_first', 'hand_off'])
    .optional(),
})

export const harryRules = z.array(rule).max(1000)
export const harryRulesSnapshotInput = z.strictObject({
  observedAt: z.iso.datetime({ offset: true }),
  complete: z.literal(true),
  rules: harryRules,
})

export type HarryRule = z.infer<typeof rule>
export const handlingLabel = {
  without_asking: 'Take action without asking',
  when_asked: 'Take action when you say so',
  ask_first: 'Ask before taking action',
  hand_off: 'Hand off to you',
} as const

export function matchHarryRules(rules: HarryRule[], query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return rules.filter(({ title, text, handling }) => {
    const searchable = [title, text, handling && handlingLabel[handling]]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return terms.every((term) => searchable.includes(term))
  })
}

export function parseHarryRulesImport(source: string) {
  const text = source.trim()
  if (!text || text.length > 500_000)
    throw new Error('Paste your saved rules or a JSON list under 500 KB.')
  if (text.startsWith('[')) return harryRules.parse(JSON.parse(text))
  return harryRules.parse(
    text
      .split(/\r?\n+/)
      .map((line) => line.replace(/^\s*(?:(?:[-*•]|\d+[.)])\s+)?/, '').trim())
      .filter(Boolean)
      .map((text) => ({ text })),
  )
}
