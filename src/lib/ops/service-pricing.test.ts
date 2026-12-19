import { describe, expect, it } from 'vitest'
import { calculateAppointmentDurationFromTotal as duration } from './availability'
import { isExcludedFromBooking } from './bookable-catalog'
import {
  copiedServicePrice,
  schedulingSubtotal,
  schedulingUnitValue,
  serviceLineTotal,
} from './service-pricing'

const cases = [
  [
    '20aa0522-7ce9-4030-88ed-8c895a8f119b',
    'Step Carpet Cleaning (Per Step Charge)',
    4,
    5,
  ],
  [
    '8a5740a1-2681-438e-9248-0309fe92bc15',
    'Small Area / Walk-in Closet (up to 100 sq ft)',
    30,
    35,
  ],
  [
    'a6994150-dfb5-4bf9-822b-40b0511a0539',
    'Regular Size Room (100 to 200 Sqft)',
    46,
    50,
  ],
  [
    '4c35e246-9936-4c90-a71c-8d94695f372e',
    'Sasquatch Size Room (200 to 400 Sqft)',
    90,
    100,
  ],
  [
    '950f6dc8-a317-4ebe-b176-ad6524c0d4d8',
    'Monster Size Room (400 to 600 Sqft)',
    138,
    155,
  ],
  [
    '8e62585b-bfe2-4354-824e-6305cd789054',
    'Jumbo Humongous Room (600 to 800 Sqft)',
    175,
    200,
  ],
  [
    '1f2f1f21-95b1-49ac-a25c-043211deedfc',
    'Oversized Room Carpet Cleaning (800+ sqft)',
    0.25,
    0.29,
  ],
  [
    'bdd5b3a0-46a6-4c22-b38c-c38949345066',
    'Legendary Restoration — Step/Landing',
    6,
    7,
  ],
  [
    '4b3fa0d1-63b9-47f2-a56f-43281cde770f',
    'Legendary Restoration — Small Area/Walk-in Closet (up to 100 sqft)',
    50,
    55,
  ],
  [
    '39a8357e-5c08-4769-ac63-eaeda737d3c7',
    'Legendary Restoration — Regular Room (100-200 sqft)',
    75,
    85,
  ],
  [
    '99b1b5d0-51b1-49d6-af3f-eb9e93468b3f',
    'Legendary Restoration — Sasquatch Size Room (200-400 sqft)',
    145,
    165,
  ],
  [
    'aed93843-b3a3-4526-8908-d1e033a3f493',
    'Legendary Restoration — Monster Size Room (400-600 sqft)',
    210,
    240,
  ],
  [
    'c557a835-5e6a-4ae6-8141-90204e114457',
    'Legendary Restoration — Jumbo Humongous Room (600-800 sqft)',
    265,
    305,
  ],
  ['a1cdceae-8f5d-4fc1-87fd-85d898d2c15b', 'Strip and Wax VCT', 2, 3],
] as const

describe('catalog changes keep calendar occupancy independent of selling prices', () => {
  for (const [id, name, old, price] of cases) {
    it(name, () => {
      expect(schedulingUnitValue(id, price)).toBe(old)
      expect(schedulingUnitValue(id, old)).toBe(old)
      expect(
        copiedServicePrice({ name_snapshot: name, unit_price: old }, price),
      ).toBe(price)
      expect(
        copiedServicePrice(
          { name_snapshot: name, unit_price: old + 1.5 },
          price,
        ),
      ).toBe(old + 1.5)
      for (const quantity of [
        1, 2, 3, 4, 6, 7, 12, 15, 20, 40, 100, 200, 850, 925, 1200, 1201, 2400,
        2401,
      ]) {
        const line = {
          service_catalog_item_id: id,
          quantity,
          unit_price: price,
        }
        const amount = serviceLineTotal(line)
        for (const extra of [0, 30, 75, 100, 175, 300]) {
          expect(duration(amount + extra, [line])).toBe(
            duration(old * quantity + extra),
          )
          expect(
            schedulingSubtotal(amount + extra, [
              {
                name_snapshot: name,
                quantity: String(quantity),
                unit_price: String(price),
              },
            ]),
          ).toBe(old * quantity + extra)
        }
      }
    })
  }
  it('keeps exact cutoffs and ignores negotiated rates and unrelated items', () => {
    const lines = [
      { name: cases[4][1], quantity: 1, unit_price: 155 },
      { name: cases[4][1], quantity: 1, unit_price: 155 },
      { name: 'Upholstery', unit_price: 50, quantity: 1 },
    ]
    expect(duration(334, lines)).toBe(120)
    expect(duration(334.01, lines)).toBe(180)
    expect(duration(634, lines)).toBe(180)
    expect(duration(634.01, lines)).toBe(240)
    expect(
      duration(320, [{ name: cases[4][1], quantity: 2, unit_price: 160 }]),
    ).toBe(180)
    expect(duration(310, lines.slice(0, 2))).toBe(120)
    expect(duration(620, [...lines, ...lines])).toBe(180)
  })
  it('rounds only oversized residential extensions and excludes both VCT items', () => {
    expect(serviceLineTotal({ name: cases[6][1] }, 850, 0.29)).toBe(247)
    expect(serviceLineTotal({ name: cases[6][1] }, 925, 0.29)).toBe(268)
    expect(
      serviceLineTotal({ name: 'Commercial carpet cleaning' }, 925, 0.35),
    ).toBe(323.75)
    for (const name of ['Strip and Wax VCT', 'Scrub and Wax VCT'])
      expect(isExcludedFromBooking({ name })).toBe(true)
  })
})
