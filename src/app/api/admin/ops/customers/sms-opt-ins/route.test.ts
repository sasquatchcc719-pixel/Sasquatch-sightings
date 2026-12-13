import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireAnyRole: vi.fn(),
  createAdminClient: vi.fn(),
  review: vi.fn(),
  record: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.requireAnyRole }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: mocks.createAdminClient,
}))
vi.mock('@/lib/ops/customer-sms-opt-ins', async (original) => ({
  ...(await original<object>()),
  reviewCustomerSmsOptIns: mocks.review,
  recordCustomerSmsOptIns: mocks.record,
}))

import { GET, POST } from './route'

const sid = `SM${'a'.repeat(32)}`
const proof = {
  sid,
  customerId: 'customer-1',
  name: 'Example Customer',
  phone: '+17195550124',
  receivedAt: '2026-11-20T18:00:00Z',
}

function recordRequest(messageSids: string[]) {
  return new NextRequest(
    'https://example.test/api/admin/ops/customers/sms-opt-ins',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageSids }),
    },
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TWILIO_PHONE_NUMBER', '+17195550100')
  mocks.requireAnyRole.mockResolvedValue({
    id: 'owner-1',
    role: 'owner',
    staff: { is_active: true },
  })
  mocks.createAdminClient.mockReturnValue({ db: true })
  mocks.review.mockResolvedValue([proof])
})

afterEach(() => vi.unstubAllEnvs())

it('restricts both review and recording to an active owner', async () => {
  mocks.requireAnyRole.mockResolvedValue({
    id: 'admin',
    role: 'admin',
    staff: null,
  })
  expect((await GET()).status).toBe(403)
  expect((await POST(recordRequest([sid]))).status).toBe(403)
  expect(mocks.createAdminClient).not.toHaveBeenCalled()
})

it('previews matched replies without writing consent or exposing the full customer phone', async () => {
  const response = await GET()
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    total: 1,
    candidates: [{ sid, name: 'Example Customer', phoneEnding: '0124' }],
  })
  expect(mocks.record).not.toHaveBeenCalled()
})

it('rechecks exactly the reviewed proof before recording', async () => {
  expect((await POST(recordRequest([sid]))).status).toBe(200)
  expect(mocks.record).toHaveBeenCalledWith({ db: true }, 'owner-1', [proof])

  mocks.record.mockClear()
  mocks.review.mockResolvedValue([])
  expect((await POST(recordRequest([sid]))).status).toBe(409)
  expect(mocks.record).not.toHaveBeenCalled()
})
