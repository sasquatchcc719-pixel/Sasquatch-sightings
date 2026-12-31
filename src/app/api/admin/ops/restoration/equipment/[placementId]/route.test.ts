// @vitest-environment node
import { NextRequest } from 'next/server'
import { describe, expect, it, vi } from 'vitest'
import { createAdminClient } from '@/supabase/server'
import { PATCH } from './route'

vi.mock('@/lib/auth', () => ({ requireAnyRole: vi.fn() }))
vi.mock('@/supabase/server', () => ({ createAdminClient: vi.fn() }))

const date = '2026-12-30'
const body = { project_id: 'job', expected_removed_on: date, removed_at: null }

function fixture(status = 'active', invoiceId: string | null = null) {
  const units = ['fan-1', 'fan-2'].map((id) => ({
    id,
    project_id: 'job',
    placed_on: date,
    removed_on: date,
    removed_at: date + 'T19:00:00Z',
    map_x: 5,
    map_y: 7,
  }))
  const writes = vi.fn()
  const db = {
    from(table: string) {
      if (table === 'restoration_projects')
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { status, invoice_id: invoiceId },
              }),
            }),
          }),
        }
      if (table === 'ops_appointments')
        return { select: () => ({ eq: async () => ({ data: [] }) }) }
      expect(table).toBe('restoration_equipment_placements')
      let matches = units
      let patch: object | undefined
      return {
        select() {
          return this
        },
        eq(key: keyof (typeof units)[number], value: string) {
          matches = matches.filter((unit) => unit[key] === value)
          return this
        },
        update(fields: object) {
          patch = fields
          writes(fields)
          return this
        },
        async maybeSingle() {
          if (patch) for (const unit of matches) Object.assign(unit, patch)
          return { data: matches[0] ?? null }
        },
      }
    },
  }
  vi.mocked(createAdminClient).mockReturnValue(
    db as unknown as ReturnType<typeof createAdminClient>,
  )
  return { units, writes }
}

function patch(fields: object) {
  return PATCH(
    new NextRequest(
      'http://localhost/api/admin/ops/restoration/equipment/fan-2',
      {
        method: 'PATCH',
        body: JSON.stringify(fields),
      },
    ),
    { params: Promise.resolve({ placementId: 'fan-2' }) },
  )
}

describe('restoring one equipment placement', () => {
  it('only clears the selected rental’s pull dates even when both units share dates', async () => {
    const { units, writes } = fixture()
    const original = structuredClone(units)
    expect((await patch(body)).status).toBe(200)
    expect(writes).toHaveBeenCalledWith({ removed_at: null, removed_on: null })
    expect(units).toEqual([
      original[0],
      { ...original[1], removed_at: null, removed_on: null },
    ])
    expect((await patch(body)).status).toBe(409)
    expect(writes).toHaveBeenCalledOnce()
  })

  it.each([
    ['closed', null],
    ['active', 'invoice'],
  ])('respects the financial lock on a %s job', async (status, invoice) => {
    const { writes } = fixture(status!, invoice)
    expect((await patch(body)).status).toBe(409)
    expect(writes).not.toHaveBeenCalled()
  })

  it('rejects mismatched jobs and stale pull dates', async () => {
    const { writes } = fixture()
    expect((await patch({ ...body, project_id: 'other' })).status).toBe(404)
    expect(
      (await patch({ ...body, expected_removed_on: '2026-12-29' })).status,
    ).toBe(409)
    expect(writes).not.toHaveBeenCalled()
  })

  it('can still pull a running unit on its own', async () => {
    const { units } = fixture()
    await patch(body)
    const removed_at = '2027-01-01T17:00:00Z'
    expect((await patch({ removed_at, removed_on: '2027-01-01' })).status).toBe(
      200,
    )
    expect(units[1]).toMatchObject({ removed_at, removed_on: '2027-01-01' })
    expect(units[0].removed_on).toBe(date)
  })
})
