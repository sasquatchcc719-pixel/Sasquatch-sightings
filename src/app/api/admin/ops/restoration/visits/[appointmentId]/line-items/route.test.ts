// @vitest-environment node
import { NextRequest } from 'next/server'
import { expect, it, vi } from 'vitest'
import { createAdminClient } from '@/supabase/server'
import { POST } from './route'

vi.mock('@/lib/auth', () => ({ requireAnyRole: vi.fn() }))
vi.mock('@/supabase/server', () => ({ createAdminClient: vi.fn() }))

function setup() {
  const catalog = [
    'DRY',
    'DRY+',
    'DRY++',
    'DHM>>',
    'DHM>',
    'NAFAN',
    'PPERH',
    'BASE',
  ].map((code) => ({
    code,
    concept_code: code,
    description: code,
    unit: code === 'PPERH' ? 'DA' : 'EA',
    is_enabled: true,
    unit_price: 10,
    after_hours: false,
    is_heavy: false,
  }))
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: { lines: [], placed: 8 }, error: null })
  const insert = vi.fn().mockReturnValue({ select: () => ({ data: [] }) })
  const db = {
    rpc,
    from(table: string) {
      if (table === 'ops_appointment_line_items') return { insert }
      const data =
        table === 'ops_appointments'
          ? { id: 'first', kind: 'restoration', restoration_project_id: 'job' }
          : { id: 'job', status: 'active' }
      return {
        select: () => ({
          eq: () => ({ data: catalog, maybeSingle: () => ({ data }) }),
        }),
      }
    },
  }
  vi.mocked(createAdminClient).mockReturnValue(db as never)
  const add = (lines: { concept_code: string; quantity: number }[]) =>
    POST(
      new NextRequest('http://localhost/', {
        method: 'POST',
        body: JSON.stringify({ lines }),
      }),
      { params: Promise.resolve({ appointmentId: 'first' }) },
    )
  return { add, insert, rpc }
}

it('adds whole units to the selected visit together with work, without flat equipment charges', async () => {
  const { add, insert, rpc } = setup()
  const response = await add([
    { concept_code: 'DRY', quantity: 7 },
    { concept_code: 'DHM>>', quantity: 1 },
    { concept_code: 'BASE', quantity: 12 },
    { concept_code: 'PPERH', quantity: 2 },
  ])
  expect(response.status).toBe(200)
  expect(insert).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledWith('add_restoration_work_equipment', {
    p_visit: 'first',
    p_project: 'job',
    p_equipment: [
      { code: 'DRY', units: 7 },
      { code: 'DHM>>', units: 1 },
    ],
    p_work: [
      expect.objectContaining({
        restoration_catalog_code: 'BASE',
        quantity: 12,
      }),
      expect.objectContaining({
        restoration_catalog_code: 'PPERH',
        quantity: 2,
      }),
    ],
  })
  expect(await response.json()).toMatchObject({ placed: 8 })
})

it.each(['DRY+', 'DRY++', 'DHM>', 'NAFAN'])(
  'places %s without any ordinary work',
  async (code) => {
    const { add, rpc, insert } = setup()
    expect((await add([{ concept_code: code, quantity: 2 }])).status).toBe(200)
    expect(rpc).toHaveBeenCalledOnce()
    expect(insert).not.toHaveBeenCalled()
  },
)

it.each([0, -1, 1.5, 61])(
  'rejects invalid unit count %d before any writes',
  async (quantity) => {
    const { add, insert, rpc } = setup()
    const response = await add([
      { concept_code: 'BASE', quantity: 10 },
      { concept_code: 'DRY', quantity },
    ])
    expect(response.status).toBe(400)
    expect(insert).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  },
)

it('keeps equipment pending if another item is unavailable', async () => {
  const { add, insert, rpc } = setup()
  const response = await add([
    { concept_code: 'DRY', quantity: 7 },
    { concept_code: 'missing', quantity: 1 },
  ])
  expect(response.status).toBe(409)
  expect(insert).not.toHaveBeenCalled()
  expect(rpc).not.toHaveBeenCalled()
})
