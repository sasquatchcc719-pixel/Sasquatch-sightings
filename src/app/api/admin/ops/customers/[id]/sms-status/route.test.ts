import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from './route'

const mocks = vi.hoisted(() => ({
  requireAnyRole: vi.fn(),
  createAdminClient: vi.fn(),
  update: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.requireAnyRole }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: mocks.createAdminClient,
}))
vi.mock('@/lib/ops/customer-sms-opt-ins', () => ({
  updateCustomerSmsStatus: mocks.update,
}))

const id = '00000000-0000-4000-8000-000000000001'
const phone = '+17195550124'
const permission = {
  status: 'opted_in',
  phone,
  method: 'text_reply',
  consentDate: '2026-12-10',
  evidence: 'Message ID 123',
  agreement: 'I agree to receive promotional texts.',
  confirmed: true,
}

function record(values: unknown) {
  return POST(
    new NextRequest(
      `https://example.test/api/admin/ops/customers/${id}/sms-status`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      },
    ),
    { params: Promise.resolve({ id }) },
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireAnyRole.mockResolvedValue({
    id: 'owner-1',
    role: 'owner',
    staff: { is_active: true },
  })
  mocks.createAdminClient.mockReturnValue({ db: true })
})

it('requires an active owner and reviewed written permission', async () => {
  expect((await record({ ...permission, evidence: '' })).status).toBe(400)
  expect((await record({ ...permission, method: 'phone_call' })).status).toBe(
    400,
  )
  expect((await record({ status: 'unknown', phone })).status).toBe(400)
  mocks.requireAnyRole.mockResolvedValue({
    role: 'admin',
    staff: { is_active: true },
  })
  expect((await record(permission)).status).toBe(403)
  expect(mocks.update).not.toHaveBeenCalled()
})

it('records the selected status for the reviewed customer and phone', async () => {
  mocks.update
    .mockResolvedValueOnce({ ok: true, status: 'opted_in' })
    .mockResolvedValueOnce({ ok: true, status: 'opted_out' })
  expect(await (await record(permission)).json()).toEqual({
    status: 'opted_in',
  })
  expect(mocks.update).toHaveBeenLastCalledWith(
    { db: true },
    'owner-1',
    id,
    permission,
  )
  const optOut = { status: 'opted_out', phone }
  expect(await (await record(optOut)).json()).toEqual({ status: 'opted_out' })
  expect(mocks.update).toHaveBeenLastCalledWith(
    { db: true },
    'owner-1',
    id,
    optOut,
  )
})
