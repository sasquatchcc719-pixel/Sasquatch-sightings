// A rate change must not move a job into a different calendar block.
// Match catalog identity AND the new rate so saved quotes and negotiated
// prices keep their existing behavior. Older invoice rows may only have a name.
const rateChanges = [
  {
    id: '20aa0522-7ce9-4030-88ed-8c895a8f119b',
    slug: 'step-carpet-cleaning-per-step-charge',
    name: 'Step Carpet Cleaning (Per Step Charge)',
    previous: 4,
    price: 5,
  },
  {
    id: '8a5740a1-2681-438e-9248-0309fe92bc15',
    slug: 'small-area-walk-in-closet-up-to-100-sqft',
    name: 'Small Area / Walk-in Closet (up to 100 sq ft)',
    previous: 30,
    price: 35,
  },
  {
    id: 'a6994150-dfb5-4bf9-822b-40b0511a0539',
    slug: 'regular-size-room-100-to-200-sqft',
    name: 'Regular Size Room (100 to 200 Sqft)',
    previous: 46,
    price: 50,
  },
  {
    id: '4c35e246-9936-4c90-a71c-8d94695f372e',
    slug: 'sasquatch-size-room-200-to-400-sqft',
    name: 'Sasquatch Size Room (200 to 400 Sqft)',
    previous: 90,
    price: 100,
  },
  {
    id: '950f6dc8-a317-4ebe-b176-ad6524c0d4d8',
    slug: 'monster-size-room-400-to-600-sqft',
    name: 'Monster Size Room (400 to 600 Sqft)',
    previous: 138,
    price: 155,
  },
  {
    id: '8e62585b-bfe2-4354-824e-6305cd789054',
    slug: 'jumbo-humungous-room-600-to800-sqft',
    name: 'Jumbo Humongous Room (600 to 800 Sqft)',
    previous: 175,
    price: 200,
  },
  {
    id: '1f2f1f21-95b1-49ac-a25c-043211deedfc',
    slug: 'oversized-room-carpet-cleaning-800-plus-sqft',
    name: 'Oversized Room Carpet Cleaning (800+ sqft)',
    previous: 0.25,
    price: 0.29,
  },
  {
    id: 'bdd5b3a0-46a6-4c22-b38c-c38949345066',
    slug: 'legendary-step',
    name: 'Legendary Restoration — Step/Landing',
    previous: 6,
    price: 7,
  },
  {
    id: '4b3fa0d1-63b9-47f2-a56f-43281cde770f',
    slug: 'legendary-hall',
    name: 'Legendary Restoration — Small Area/Walk-in Closet (up to 100 sqft)',
    previous: 50,
    price: 55,
  },
  {
    id: '39a8357e-5c08-4769-ac63-eaeda737d3c7',
    slug: 'legendary-regular',
    name: 'Legendary Restoration — Regular Room (100-200 sqft)',
    previous: 75,
    price: 85,
  },
  {
    id: '99b1b5d0-51b1-49d6-af3f-eb9e93468b3f',
    slug: 'legendary-sasquatch',
    name: 'Legendary Restoration — Sasquatch Size Room (200-400 sqft)',
    previous: 145,
    price: 165,
  },
  {
    id: 'aed93843-b3a3-4526-8908-d1e033a3f493',
    slug: 'legendary-monster',
    name: 'Legendary Restoration — Monster Size Room (400-600 sqft)',
    previous: 210,
    price: 240,
  },
  {
    id: 'c557a835-5e6a-4ae6-8141-90204e114457',
    slug: 'legendary-jumbo',
    name: 'Legendary Restoration — Jumbo Humongous Room (600-800 sqft)',
    previous: 265,
    price: 305,
  },
  {
    id: 'a1cdceae-8f5d-4fc1-87fd-85d898d2c15b',
    slug: 'strip-and-wax-vct',
    name: 'Strip and Wax VCT',
    previous: 2,
    price: 3,
  },
]
type ServiceRef = {
  service_catalog_item_id?: string | null
  service_id?: string | null
  name_snapshot?: string | null
  name?: string | null
  description?: string | null
  catalog_slug?: string | null
}
export type PricedLine = ServiceRef & {
  quantity?: number | string | null
  unit_price?: number | string | null
}

function rateChange(line: ServiceRef) {
  const id = line.service_catalog_item_id || line.service_id
  if (id) return rateChanges.find((r) => r.id === id)
  const name = (
    line.name_snapshot ||
    line.name ||
    line.description ||
    ''
  ).trim()
  return rateChanges.find(
    (r) => r.name === name || r.slug === line.catalog_slug,
  )
}

export function copiedServicePrice(
  line: PricedLine,
  catalogPrice?: number | null,
) {
  const rate = rateChange(line)
  return rate &&
    Number(line.unit_price) === rate.previous &&
    Number(catalogPrice) === rate.price
    ? rate.price
    : line.unit_price
}

// Only the new oversized residential rate rounds the measured extension.
// Work in cents first to avoid rounding e.g. 850 x $0.29 down to $246.
export function serviceLineTotal(
  line: PricedLine,
  qty = Number(line.quantity),
  price = Number(line.unit_price),
) {
  if (price === 0.29 && rateChange(line)?.price === price)
    return Math.round((qty * 29) / 100)
  return qty * price
}

export function schedulingUnitValue(id: string, price: number) {
  const rate = rateChange({ service_catalog_item_id: id })
  return rate && price === rate.price ? rate.previous : price
}

// Preserve the caller's treatment of travel, discounts and minimum adjustments.
export function schedulingSubtotal(
  subtotal: number,
  lines: readonly PricedLine[],
) {
  const difference = lines.reduce((sum, line) => {
    const rate = rateChange(line)
    if (!rate || Number(line.unit_price) !== rate.price) return sum
    const qty = Number(line.quantity)
    return Number.isFinite(qty) && qty > 0
      ? sum + serviceLineTotal(line) - qty * rate.previous
      : sum
  }, 0)
  return difference ? Math.round((subtotal - difference) * 100) / 100 : subtotal
}
