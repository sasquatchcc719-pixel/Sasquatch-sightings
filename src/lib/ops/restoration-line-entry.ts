import OpenAI from 'openai'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  EMERGENCY_SERVICE_CONCEPT_CODE,
  normalizeRestorationCatalogItem,
  resolveVariant,
  type LossContext,
  type RestorationCatalogItem,
} from '@/lib/ops/restoration-catalog'
import { isDailyBilled } from '@/lib/ops/restoration-daily-billing'
import { trimRequest } from '@/lib/ops/restoration-trim'

/**
 * Speech / shorthand -> restoration line items.
 *
 * The division of labour is the whole point. The model does the fuzzy half:
 * turning "remove carpet, 4 foot flood cut, 2 foot flood cut, remove pad, spray
 * antimicrobial" into a list of CONCEPTS. It never sees or chooses a price.
 * The loss context on the project — water category, time of call — then resolves
 * each concept to exactly one Xactimate code deterministically.
 *
 * That keeps a wrong guess cheap: the worst case is the wrong row appearing in a
 * list Charles confirms, never a silently mispriced invoice.
 */

export type ParsedLine = {
  conceptCode: string
  /** Other prices for the same work may already be on the visit. */
  variantCodes?: string[]
  label: string
  code: string
  unit: string
  unitPrice: number
  quantity: number | null
  /** Priced per 24-hour period: the spoken number is units, not a quantity. */
  daily: boolean
  /** Days spoken out loud, if any. Never assumed — the screen defaults it. */
  days: number | null
  heard: string
  confidence: 'high' | 'low'
}

export type ParseResult =
  | { ok: true; lines: ParsedLine[]; unmatched: string[]; visitNote?: string[] }
  | { ok: false; error: string }

const MODEL = process.env.RESTORATION_ENTRY_MODEL || 'gpt-5.5'

export async function loadEnabledCatalog(
  supabase: SupabaseClient,
): Promise<RestorationCatalogItem[]> {
  const { data } = await supabase
    .from('restoration_catalog_items')
    .select(
      'id, code, description, unit, unit_price, water_category, after_hours, is_heavy, concept_code, concept_label, is_enabled, quickbooks_item_id',
    )
    .eq('is_enabled', true)
  return (data ?? []).map((r) => ({
    ...normalizeRestorationCatalogItem(r as RestorationCatalogItem),
    unit_price: Number(r.unit_price),
  }))
}

/** One choice per distinct piece of work — never one per price variant. */
function conceptMenu(items: RestorationCatalogItem[]) {
  const seen = new Map<string, { code: string; label: string; unit: string }>()
  for (const item of items) {
    if (seen.has(item.concept_code)) continue
    seen.set(item.concept_code, {
      code: item.concept_code,
      label: item.concept_label,
      unit: item.unit,
    })
  }
  return Array.from(seen.values())
}

type Scan = {
  lines: Array<{
    concept_id: string
    heard: string
    quantity: number | null
    days: number | null
    confident: boolean
  }>
  unmatched: string[]
  visitNote?: string[]
}

// Only shortcut an entire, affirmative request. Keep corrections, multiple
// items, and field observations together for the full scan.
function isEmergencyCallRequest(transcript: string) {
  const words = transcript
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/[\s-]+/g, ' ')
  return /^(?:please )?(?:add )?(?:(?:the|an|one|1) )?emergency (?:service )?(?:call(?: fee)?|fee)(?: after hours)?$/.test(
    words,
  )
}

export async function parseRestorationLines(
  supabase: SupabaseClient,
  params: {
    transcript: string
    context: LossContext
    includeVisitNote?: boolean
  },
): Promise<ParseResult> {
  const transcript = params.transcript.trim()
  if (!transcript) return { ok: true, lines: [], unmatched: [] }

  const items = await loadEnabledCatalog(supabase)
  if (items.length === 0)
    return { ok: false, error: 'restoration catalog is empty' }

  const trim = trimRequest(transcript)
  if (trim || isEmergencyCallRequest(transcript)) {
    return resolveScan(items, params, {
      lines: [
        {
          concept_id: trim ? 'TRID' : EMERGENCY_SERVICE_CONCEPT_CODE,
          heard: transcript,
          quantity: trim ? trim.quantity : 1,
          days: null,
          confident: true,
        },
      ],
      unmatched: [],
      visitNote: trim?.visitNote ?? [],
    })
  }

  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) return { ok: false, error: 'OPENAI_API_KEY not configured' }

  const menu = conceptMenu(items)
  const menuText = menu
    .map((m) => `${m.code}\t${m.label}\t(${m.unit})`)
    .join('\n')

  const system = [
    "You convert a restoration technician's spoken notes into line items.",
    'You are given a menu of work concepts, each with an ID, a description, and a unit.',
    'Return ONLY concepts from the menu, by their exact ID.',
    'The technician speaks in shorthand and may correct themselves mid-sentence;',
    'take the corrected version. Order does not matter. Ignore chatter that is not work.',
    '',
    'Never choose a price, a water category, or an after-hours variant — those are',
    'decided elsewhere. Pick only the kind of work.',
    '',
    'If a quantity is clearly stated ("four hundred square feet", "sixty feet of"),',
    'return it as a number. If not stated, return null. Never invent a quantity.',
    'Door and window casing, casing legs and door trim removed intact or detached are Trim - Detach (TRID), not baseboard or door removal.',
    'For TRID, include the length in heard. Use total linear feet, multiplying pieces by length once (two 7-foot legs = 14 LF). Return null for a count alone. Do not infer the header, demolition or disposal.',
    '',
    'Equipment is rented by the day. For equipment, the number spoken is HOW MANY',
    'units ("eight fans" is eight air movers), and it goes in "quantity". If they',
    'also say how long it runs ("for four days"), put that in "days". If they do',
    'not say, return null for days — do not assume a length.',
    '',
    'Put anything you could not confidently match into "unmatched" rather than',
    'guessing at a concept.',
    'Include explicit requests for catalog fees in lines, even if no field work is described.',
    'An emergency service fee means the Emergency service call concept. Respect corrections and exclusions.',
    ...(params.includeVisitNote
      ? [
          '',
          'Separately, return visitNote as short, plain sentences for a customer and insurance adjuster, one sentence per array entry.',
          'Use only facts from the technician. Include observations, locations, reasons, work performed and planned follow-up even if there is no matching charge.',
          'Keep plans and uncertainty distinct from completed work. Honor corrections. Never infer work from an invoice request, catalog description or suggested quantity.',
          'In visitNote only, omit pricing, billing instructions, codes, fees, office reminders and casual conversation.',
          'For a fee alone, return the requested line in lines and set visitNote to [].',
          'Observations and future plans alone do not create billable items. Only list unrecognized work in unmatched.',
        ]
      : []),
  ].join('\n')

  const schema = {
    type: 'object',
    additionalProperties: false,
    required: params.includeVisitNote
      ? ['lines', 'unmatched', 'visitNote']
      : ['lines', 'unmatched'],
    properties: {
      lines: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['concept_id', 'heard', 'quantity', 'days', 'confident'],
          properties: {
            concept_id: { type: 'string' },
            heard: { type: 'string', description: 'the words this came from' },
            quantity: { type: ['number', 'null'] },
            days: { type: ['number', 'null'], description: 'equipment only' },
            confident: { type: 'boolean' },
          },
        },
      },
      unmatched: { type: 'array', items: { type: 'string' } },
      ...(params.includeVisitNote
        ? {
            visitNote: { type: 'array', items: { type: 'string' } },
          }
        : {}),
    },
  }

  let parsed: Scan
  try {
    const openai = new OpenAI({ apiKey })
    const completion = await openai.chat.completions.create({
      model: MODEL,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: `MENU (id, description, unit):\n${menuText}\n\nTECHNICIAN SAID:\n${transcript}`,
        },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'restoration_lines', strict: true, schema },
      },
    })
    const raw = completion.choices[0]?.message?.content
    if (!raw) return { ok: false, error: 'no response from the model' }
    parsed = JSON.parse(raw)
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'extraction failed',
    }
  }

  // Check this line's own words, never a measurement for nearby work.
  for (const entry of parsed.lines ?? []) {
    if (entry.concept_id !== 'TRID') continue
    const heard = entry.heard ?? ''
    const measured = trimRequest(heard)
    if (measured) entry.quantity = measured.quantity
    else if (!/(?:foot|feet|ft|lf)\b|['′’]/i.test(heard)) entry.quantity = null
  }
  return resolveScan(items, params, parsed)
}

function resolveScan(
  items: RestorationCatalogItem[],
  params: { context: LossContext; includeVisitNote?: boolean },
  parsed: Scan,
): ParseResult {
  const lines: ParsedLine[] = []
  const unmatched = [...(parsed.unmatched ?? [])]

  for (const entry of parsed.lines ?? []) {
    // resolveVariant only accepts an exact, enabled catalog concept.
    const hit = resolveVariant(items, entry.concept_id, params.context)
    if (!hit) {
      unmatched.push(entry.heard || entry.concept_id)
      continue
    }
    lines.push({
      conceptCode: entry.concept_id,
      ...(params.includeVisitNote
        ? {
            variantCodes: items
              .filter((item) => item.concept_code === entry.concept_id)
              .map((item) => item.code),
          }
        : {}),
      label: hit.concept_label,
      code: hit.code,
      unit: hit.unit,
      unitPrice: hit.unit_price,
      daily: isDailyBilled(hit.description, hit.unit),
      days:
        typeof entry.days === 'number' &&
        Number.isFinite(entry.days) &&
        entry.days > 0
          ? entry.days
          : null,
      quantity:
        typeof entry.quantity === 'number' && Number.isFinite(entry.quantity)
          ? entry.quantity
          : null,
      heard: entry.heard ?? '',
      confidence: entry.confident ? 'high' : 'low',
    })
  }

  if (!params.includeVisitNote) return { ok: true, lines, unmatched }
  // Discard obvious billing text even if the model includes it. Never fall
  // back to copying the raw work transcript into a customer-facing note.
  const billing =
    /[$€£]|\b(?:dollars?|pricing|prices?|bill(?:ing|ed)?|invoice[sd]?|fees?|line items?|surcharge[sd]?|charge[sd]?|subtotal|discounts?)\b/i
  const visitNote = (Array.isArray(parsed.visitNote) ? parsed.visitNote : [])
    .filter((s): s is string => typeof s === 'string' && !billing.test(s))
    .map((s) => s.trim())
    .filter(Boolean)
  return { ok: true, lines, unmatched, visitNote }
}
