// @vitest-environment node
import { createClient } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ adminClient: vi.fn() }))
vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.adminClient }))
vi.mock('@/lib/ops/business-health', () => ({
  loadCustomerValueIndex: vi.fn().mockResolvedValue(new Map()),
}))

import { loadHistoricalJobPins } from './public-job-coverage.server'

it('maps a completed service with saved site GPS and rejects a city-only coordinate', async () => {
  const cityOnly = {
    id: 'address-a',
    customer_id: 'customer-a',
    street_1: '123 Test Lane',
    city: 'Monument',
    state: 'CO',
    zip_code: '80132',
    latitude: 39.091659,
    longitude: -104.872758,
    geocode_source: 'nominatim-backfill',
    geocoded_at: '2026-01-01T10:00:00Z',
    visits: [{ gps_lat: null, gps_lng: null }],
  }
  const gps = { gps_lat: 39.11, gps_lng: -104.893 }
  const withSiteGps = {
    ...cityOnly,
    id: 'address-b',
    street_1: '456 Test Lane',
    visits: [{ gps_lat: null, gps_lng: null }, gps],
  }

  const request = vi.fn(async (input: RequestInfo | URL) => {
    const params = new URL(String(input)).searchParams
    if (!params.has('visits.status')) return Response.json([])
    expect(params.get('visits.status')).toBe('eq.completed')
    expect(params.get('visits.kind')).toBe('eq.service')
    expect(params.get('visits.or')).toContain(
      'visit_type.neq.commercial_measurement',
    )
    expect(params.get('customer.or')).toContain('is_internal.eq.false')
    return Response.json([cityOnly, withSiteGps])
  })
  mocks.adminClient.mockReturnValue(
    createClient('https://sightings.example.test', 'fixture-key', {
      global: { fetch: request },
      auth: { persistSession: false },
    }),
  )

  const pins = await loadHistoricalJobPins([])
  expect(pins).toHaveLength(1)
  expect(Object.keys(pins[0]).sort()).toEqual([
    'gps_fuzzy_lat',
    'gps_fuzzy_lng',
    'id',
  ])
  expect(pins[0].gps_fuzzy_lat).not.toBe(gps.gps_lat)
  expect(pins[0].gps_fuzzy_lat).toBeCloseTo(gps.gps_lat, 2)
  expect(pins[0].gps_fuzzy_lng).not.toBe(gps.gps_lng)
  expect(pins[0].gps_fuzzy_lng).toBeCloseTo(gps.gps_lng, 2)
})
