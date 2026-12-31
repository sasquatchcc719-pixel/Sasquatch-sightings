import { describe, expect, it } from 'vitest'
import {
  categoryAt,
  isBillable,
  listConcepts,
  matchesRestorationCatalogSearch,
  needsTrimLength,
  normalizeRestorationCatalogItem,
  resolveVariant,
  type RestorationCatalogItem,
} from './restoration-catalog'

// Real rows from the Colorado WTR price list (2024-01-29).
function item(
  code: string,
  price: number,
  opts: Partial<RestorationCatalogItem> = {},
): RestorationCatalogItem {
  return {
    id: code,
    code,
    description: code,
    unit: 'SF',
    unit_price: price,
    water_category: null,
    after_hours: false,
    is_heavy: false,
    concept_code: 'EXT',
    concept_label: 'Water extraction from carpeted floor',
    is_enabled: true,
    quickbooks_item_id: 'qb-1',
    ...opts,
  }
}

const EXTRACTION: RestorationCatalogItem[] = [
  item('EXT', 0.58),
  item('EXT+', 0.71, { is_heavy: true }),
  item('EXTA', 0.86, { after_hours: true }),
  item('EXTA+', 1.04, { after_hours: true, is_heavy: true }),
  item('EXTG', 0.9, { water_category: 2 }),
  item('EXTG+', 1.08, { water_category: 2, is_heavy: true }),
  item('EXTGA', 1.38, { water_category: 2, after_hours: true }),
  item('EXTS', 1.47, { water_category: 3 }),
  item('EXTS+', 1.73, { water_category: 3, is_heavy: true }),
  item('EXTSA', 2.12, { water_category: 3, after_hours: true }),
]

describe('resolveVariant', () => {
  it('picks the clean-water rate for a Cat 1 daytime loss', () => {
    const hit = resolveVariant(EXTRACTION, 'EXT', {
      waterCategory: 1,
      afterHours: false,
    })
    expect(hit?.code).toBe('EXT')
    expect(hit?.unit_price).toBe(0.58)
  })

  it('picks the Cat 3 rate for the Jill loss rather than the Cat 1 rate', () => {
    // Exterior water, dirty, sat four days: Category 3.
    const hit = resolveVariant(EXTRACTION, 'EXT', {
      waterCategory: 3,
      afterHours: false,
    })
    expect(hit?.code).toBe('EXTS')
    expect(hit?.unit_price).toBe(1.47)
  })

  it('combines category, after hours, and heavy', () => {
    expect(
      resolveVariant(EXTRACTION, 'EXT', {
        waterCategory: 3,
        afterHours: false,
        heavy: true,
      })?.code,
    ).toBe('EXTS+')
    expect(
      resolveVariant(EXTRACTION, 'EXT', {
        waterCategory: 2,
        afterHours: true,
      })?.code,
    ).toBe('EXTGA')
  })

  it('degrades downward when the exact variant does not exist', () => {
    // No Cat 3 + after hours + heavy row exists; fall back, never fail.
    const hit = resolveVariant(EXTRACTION, 'EXT', {
      waterCategory: 3,
      afterHours: true,
      heavy: true,
    })
    // Category is relaxed last, so this must stay on the Cat 3 rate ($2.12)
    // rather than dropping to the Cat 1 heavy rate ($1.04).
    expect(hit?.code).toBe('EXTSA')
    expect(hit?.unit_price).toBe(2.12)
  })

  it('falls back to a lower category rather than dead-ending', () => {
    const catOneOnly = [item('FCC', 0.76, { concept_code: 'FCC' })]
    const hit = resolveVariant(catOneOnly, 'FCC', {
      waterCategory: 3,
      afterHours: false,
    })
    expect(hit?.code).toBe('FCC')
  })

  it('ignores disabled items and unknown concepts', () => {
    const disabled = EXTRACTION.map((i) => ({ ...i, is_enabled: false }))
    expect(
      resolveVariant(disabled, 'EXT', { waterCategory: 1, afterHours: false }),
    ).toBeNull()
    expect(
      resolveVariant(EXTRACTION, 'NOPE', {
        waterCategory: 1,
        afterHours: false,
      }),
    ).toBeNull()
  })
})

describe('listConcepts', () => {
  it('collapses every price variant into one choice', () => {
    const concepts = listConcepts(EXTRACTION)
    expect(concepts).toHaveLength(1)
    expect(concepts[0].label).toBe('Water extraction from carpeted floor')
  })
})

it('rejects room perimeter and missing trim lengths on work and estimates', () => {
  expect(needsTrimLength('TRID', { map_room_ids: ['bed'], quantity: 54 })).toBe(
    true,
  )
  expect(needsTrimLength('TRIDA', { quantity: null })).toBe(true)
  expect(needsTrimLength('TRID', { quantity: 14 })).toBe(false)
  expect(needsTrimLength('BASE', { map_room_ids: ['bed'] })).toBe(false)
})

it('finds trim detach by casing aliases without confusing it with baseboard or demolition', () => {
  for (const query of [
    'casing',
    'casings',
    'door casing',
    'detach door trim',
    'window casing',
    'casing detached',
  ]) {
    expect(
      matchesRestorationCatalogSearch(query, ['Trim - Detach', 'TRIDA']),
    ).toBe(true)
    expect(
      matchesRestorationCatalogSearch(query, ['Tear out baseboard', 'BASE']),
    ).toBe(false)
    expect(
      matchesRestorationCatalogSearch(query, ['Tear out trim', 'TRI']),
    ).toBe(false)
  }
})

describe('antimicrobial search', () => {
  const catalog = [
    item('GRM', 0.34, {
      concept_code: 'GRM',
      concept_label: 'Apply anti-microbial agent to surface',
      description: 'Apply anti-microbial agent to surface',
    }),
    item('GRMA', 0.49, {
      concept_code: 'GRM',
      concept_label: 'Apply anti-microbial agent to surface',
      description: 'Apply anti-microbial agent to surface - after hours',
      after_hours: true,
    }),
  ]

  it.each([
    'Apply antimicrobial',
    'apply anti-microbial',
    'apply anti microbial',
    'apply anti‑microbial',
    'spray antimicrobial',
    'anamarcobial',
  ])('finds the existing catalog item for %s', (query) => {
    const hit = resolveVariant(catalog, 'GRM', { waterCategory: 1, afterHours: false })!
    expect(hit.unit_price).toBe(0.34)
    expect(matchesRestorationCatalogSearch(query, [hit.concept_label, hit.description, hit.code])).toBe(true)
    expect(matchesRestorationCatalogSearch(query, ['Apply cleaning agent', 'GRMBIO'])).toBe(false)
  })

  it('matches after-hours wording only when that resolved rate is present', () => {
    const query = 'apply antimicrobial after hours'
    const fields = (row: RestorationCatalogItem) => [row.concept_label, row.description, row.code]
    const daytime = resolveVariant(catalog, 'GRM', { waterCategory: 1, afterHours: false })!
    const afterHours = resolveVariant(catalog, 'GRM', { waterCategory: 1, afterHours: true })!
    expect(matchesRestorationCatalogSearch(query, fields(daytime))).toBe(false)
    expect(matchesRestorationCatalogSearch(query, fields(afterHours))).toBe(true)
    expect(afterHours.unit_price).toBe(0.49)
  })
})

describe('emergency service variants', () => {
  const emergencyItems = [
    item('ESRV', 295.92, {
      description: 'Emergency service call - after business hours',
      unit: 'EA',
      concept_code: 'ESRV',
      concept_label: 'Emergency service call - after business hours',
    }),
    item('ESRVD', 197.29, {
      description: 'Emergency service call - during business hours',
      unit: 'EA',
      concept_code: 'ESRVD',
      concept_label: 'Emergency service call - during business hours',
    }),
  ].map(normalizeRestorationCatalogItem)

  it('keeps price selection deterministic from the loss context', () => {
    expect(
      resolveVariant(emergencyItems, 'ESRVD', {
        waterCategory: 1,
        afterHours: false,
      }),
    ).toMatchObject({ code: 'ESRVD', unit_price: 197.29 })
    expect(
      resolveVariant(emergencyItems, 'ESRVD', {
        waterCategory: 1,
        afterHours: true,
      }),
    ).toMatchObject({ code: 'ESRV', unit_price: 295.92 })
  })

  it("finds the after-hours item using the technician's natural wording", () => {
    const afterHours = resolveVariant(emergencyItems, 'ESRVD', {
      waterCategory: 1,
      afterHours: true,
    })!

    expect(
      matchesRestorationCatalogSearch('emergency service fee after hours', [
        afterHours.concept_label,
        afterHours.description,
        afterHours.code,
      ]),
    ).toBe(true)
    expect(
      matchesRestorationCatalogSearch('emergency service fee after hours', [
        'Emergency service call',
        'Emergency service call - during business hours',
        'ESRVD',
      ]),
    ).toBe(false)
  })
})

describe('isBillable', () => {
  it('requires a QuickBooks mapping before an item can reach an invoice', () => {
    expect(isBillable(item('EXT', 0.58))).toBe(true)
    expect(isBillable(item('EXT', 0.58, { quickbooks_item_id: null }))).toBe(
      false,
    )
    expect(isBillable(item('EXT', 0.58, { is_enabled: false }))).toBe(false)
  })
})

describe('categoryAt', () => {
  it('applies the category in effect when the work was performed', () => {
    const events = [
      { water_category: 1, effective_at: '2026-08-26T08:00:00Z' },
      { water_category: 3, effective_at: '2026-08-30T09:00:00Z' },
    ]
    expect(categoryAt(events, new Date('2026-08-27T12:00:00Z'))).toBe(1)
    expect(categoryAt(events, new Date('2026-08-30T18:00:00Z'))).toBe(3)
  })

  it('falls back when no event precedes the moment', () => {
    expect(categoryAt([], new Date('2026-08-30T18:00:00Z'), 2)).toBe(2)
  })
})
