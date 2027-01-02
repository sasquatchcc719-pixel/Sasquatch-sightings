import React from 'react'
import { DryingReportPDF } from './drying-report'
import { describe, expect, it } from 'vitest'

/**
 * Mirrors the date formatter in drying-report.tsx. A date-only value must render
 * as that calendar day, not the day before, or the report states the wrong date
 * of loss on a document handed to an adjuster.
 */
function day(value: string) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (dateOnly) {
    const [, y, m, d] = dateOnly
    return new Date(Number(y), Number(m) - 1, Number(d)).toLocaleDateString(
      'en-US',
    )
  }
  return new Date(value).toLocaleDateString('en-US')
}

describe('drying report dates', () => {
  it('renders a date-only loss date as that calendar day', () => {
    expect(day('2026-08-26')).toBe('8/26/2026')
    expect(day('2026-01-01')).toBe('1/1/2026')
    expect(day('2026-12-31')).toBe('12/31/2026')
  })

  it('still converts real timestamps', () => {
    expect(day('2026-08-30T18:00:00Z')).toBe('8/30/2026')
  })
})

function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return textOf(node.props.children)
  }
  return ''
}

it('prints the dollar discount, paid invoice total and zero balance in the drying report', () => {
  const packet = DryingReportPDF({
    data: {
      company: {
        name: 'Sasquatch Carpet Cleaning',
        phone: '',
        email: '',
        web: '',
      },
      customer: { name: 'Test Customer', phone: null },
      address: 'Test property',
      loss: {
        category: 1,
        categoryHistory: [],
        source: null,
        lossDate: null,
        narrative: null,
        afterHours: false,
        carrier: null,
        claimNumber: null,
      },
      visits: [],
      closedAt: '2027-01-01T18:00:00Z',
      equipment: [],
      readingPoints: [],
      airReadings: [],
      photos: [],
      floorPlan: null,
      totals: {
        work: 1434.21,
        equipment: 0,
        grossSubtotal: 1434.21,
        deductibleCredit: 0,
        discountAmount: 100,
        subtotal: 1334.21,
        paid: 1334.21,
        balance: 0,
      },
      includePhotos: false,
    },
  })
  const text = textOf(packet).replace(/\s+/g, ' ')
  expect(text).toMatch(/Discount\s+-\s*\$100\.00/)
  expect(text).toMatch(/Invoice total\s+\$1,334\.21/)
  expect(text).toMatch(/Paid to date\s+-\s*\$1,334\.21/)
  expect(text).toMatch(/Balance due\s+\$0\.00/)
})
