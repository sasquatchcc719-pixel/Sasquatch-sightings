import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceJobEvidence } from '../src/lib/invoice-job-evidence.mjs'

const catalog = [
  { id: 'room', name: 'Regular Size Room (100 to 200 Sqft)', category: 'Carpet Cleaning', pricing_unit: 'fixed' },
  { id: 'step', name: 'Step Carpet Cleaning', category: 'Carpet Cleaning', pricing_unit: 'per_step' },
  { id: 'oversized', name: 'Oversized Room Carpet Cleaning (800+ sqft)', category: 'Carpet Cleaning', pricing_unit: 'per_sqft' },
  { id: 'fee', name: 'Card fee', category: 'Carpet Cleaning', pricing_unit: 'fixed' },
  { id: 'tip', name: 'Gratuity', category: 'Carpet Cleaning', pricing_unit: 'fixed' },
]

test('saved service quantities retain units and do not expose invoice descriptions or prices', () => {
  const evidence = invoiceJobEvidence([
    { service_catalog_item_id: 'room', quantity: 3, description: 'Private fixture address', unit_price: 46 },
    { service_catalog_item_id: 'step', quantity: 2 },
    { service_catalog_item_id: 'oversized', quantity: '836.00' },
  ], catalog)
  assert.deepEqual(evidence, {
    serviceType: 'Carpet Cleaning',
    rooms: 'Regular Size Room (100 to 200 Sqft): recorded invoice quantity 3 (catalog billing unit: fixed); Step Carpet Cleaning: recorded invoice quantity 2 (catalog billing unit: per_step); Oversized Room Carpet Cleaning (800+ sqft): recorded invoice quantity 836 (catalog billing unit: per_sqft)',
  })
  assert.ok(!evidence.rooms.includes('Private fixture address'))
})

test('excluded work, fees, tips, unknown catalog items, and invalid quantities are omitted', () => {
  const evidence = invoiceJobEvidence([
    { service_catalog_item_id: 'room', quantity: 3, excluded_at: '2026-12-01' },
    { service_catalog_item_id: 'step', quantity: 0 },
    { service_catalog_item_id: 'room', quantity: -1 },
    { service_catalog_item_id: 'room', quantity: 'invalid' },
    { service_catalog_item_id: 'fee', quantity: 1 },
    { service_catalog_item_id: 'tip', quantity: 1 },
    { service_catalog_item_id: 'unknown', quantity: 1 },
    { service_catalog_item_id: null, quantity: 1 },
  ], catalog)
  assert.deepEqual(evidence, { serviceType: 'Professional cleaning', rooms: '' })
})
