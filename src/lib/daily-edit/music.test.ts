import { describe, expect, it } from 'vitest'
import { musicIsInSeason } from './music'

describe('seasonal soundtrack availability', () => {
  it.each([
    ['2026-12-01T06:59:59Z', false],
    ['2026-12-01T07:00:00Z', true],
    ['2027-01-01T06:59:59Z', true],
    ['2027-01-01T07:00:00Z', false],
  ] as const)(
    'checks December eligibility in Colorado at %s',
    (time, allowed) => {
      expect(musicIsInSeason({ months: [12] }, new Date(time))).toBe(allowed)
    },
  )
})
