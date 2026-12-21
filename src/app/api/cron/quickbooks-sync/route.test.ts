// @vitest-environment node
import { NextRequest } from 'next/server'
import { afterEach, expect, it, vi } from 'vitest'
import { reconcileQuickBooksPayments } from '@/lib/ops/quickbooks-payment-reconciliation'
import { createAdminClient } from '@/supabase/server'
import { GET } from './route'

vi.mock('@/supabase/server', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/quickbooks-api', () => ({}))
vi.mock('@/lib/quickbooks-auth', () => ({
  getQBConnectionStatus: vi.fn(async () => ({
    connected: true,
    sync_enabled: true,
  })),
}))
vi.mock('@/lib/ops/quickbooks-sync-jobs', () => ({
  resumeQuickBooksAuthorizationJobs: vi.fn(),
}))
vi.mock('@/lib/ops/quickbooks-sync-reconciliation', () => ({
  reconcileMissingInvoiceQuickBooksJobs: vi.fn(async () => ({
    promotedDrafts: 0,
    queuedInvoices: 0,
  })),
}))
vi.mock('@/lib/ops/quickbooks-payment-reconciliation', () => ({
  reconcileQuickBooksPayments: vi.fn(async () => 2),
}))
vi.mock('@/lib/telegram', () => ({ sendTelegramNotification: vi.fn() }))

afterEach(() => vi.unstubAllEnvs())

it('reconciles incoming invoice payments while the outbound queue is idle', async () => {
  vi.stubEnv('CRON_SECRET', 'test-secret')
  const emptyResult = { data: [], error: null }
  const query = {
    update: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(emptyResult),
  }
  const db = { from: vi.fn().mockReturnValue(query) }
  vi.mocked(createAdminClient).mockReturnValue(
    db as unknown as ReturnType<typeof createAdminClient>,
  )

  const result = await GET(
    new NextRequest('https://example.test/api/cron/quickbooks-sync', {
      headers: { authorization: 'Bearer test-secret' },
    }),
  )

  expect(reconcileQuickBooksPayments).toHaveBeenCalledWith(db)
  expect(result.status).toBe(200)
  await expect(result.json()).resolves.toMatchObject({
    processed: 0,
    paymentsUpdated: 2,
  })
})
