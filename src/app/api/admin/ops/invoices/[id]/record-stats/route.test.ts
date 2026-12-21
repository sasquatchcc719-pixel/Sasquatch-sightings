// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  record: vi.fn(),
  update: vi.fn(),
  db: {
    from: vi.fn(),
  },
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: async () => ({ id: 'staff' }) }))
vi.mock('@/supabase/server', () => ({ createAdminClient: () => mocks.db }))
vi.mock('@/lib/ops/revenue-from-invoice', () => ({
  recordRevenueFromOpsInvoice: mocks.record,
}))
vi.mock('@/lib/ops/communications', () => ({
  sendOpsLifecycleCommunications: vi.fn(),
}))
vi.mock('@/lib/quickbooks-api', () => ({
  syncAppointmentToQuickBooks: async () => undefined,
}))
vi.mock('@/lib/ops/drip-campaign', () => ({ enrollCustomerInDrip: vi.fn() }))
vi.mock('@/lib/ops/tech-job-access', () => ({
  assertTechInvoiceAccess: vi.fn(),
}))
vi.mock('@/lib/ops/review-requests', () => ({
  suppressPostJobReviewRequest: vi.fn(),
}))
vi.mock('@/lib/ops/invoice-on-completion', () => ({
  promoteInvoiceOnJobCompletion: vi.fn(),
}))
vi.mock('@/lib/ops/invoice-email-delivery', () => ({
  emailInvoiceOnJobCompletion: vi.fn(),
}))
vi.mock('@/lib/ops/warranty-appointment', () => ({
  isWarrantyAppointment: () => false,
}))
import { POST } from './route'

function setup() {
  mocks.record.mockResolvedValue({
    ok: true,
    skipped: false,
    entry_id: 'entry',
  })
  mocks.update.mockReturnValue({ eq: async () => ({ error: null }) })
  mocks.db.from.mockImplementation((table) => ({
    select: () => ({
      eq: () => ({
        single: async () => ({
          data:
            table === 'ops_invoices'
              ? { appointment_id: 'appointment' }
              : { id: 'appointment', status: 'booked', completed_at: null },
        }),
      }),
    }),
    update: mocks.update,
  }))
}

describe('record-stats completion timing', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it('records stats with the same server finish instant subsequently persisted on the appointment', async () => {
    setup()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-03T18:00:00Z'))
    const response = await POST(
      new NextRequest('https://example.test/api', {
        method: 'POST',
        body: JSON.stringify({ mark_completed: true, drive_minutes: 120 }),
      }),
      { params: Promise.resolve({ id: 'invoice' }) },
    )
    expect(response.status).toBe(200)
    expect(mocks.record).toHaveBeenCalledWith(
      mocks.db,
      expect.objectContaining({
        completedAt: '2026-12-03T18:00:00.000Z',
        driveMinutes: 120,
      }),
    )
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        completed_at: '2026-12-03T18:00:00.000Z',
      }),
    )
  })

  it('does not invent a finish time for a stats-only request that keeps the appointment open', async () => {
    setup()
    const response = await POST(
      new NextRequest('https://example.test/api', {
        method: 'POST',
        body: JSON.stringify({ mark_completed: false }),
      }),
      { params: Promise.resolve({ id: 'invoice' }) },
    )
    expect(response.status).toBe(200)
    expect(mocks.record).toHaveBeenCalledWith(
      mocks.db,
      expect.objectContaining({ completedAt: undefined }),
    )
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
