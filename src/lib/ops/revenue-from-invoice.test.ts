// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { recordRevenueFromOpsInvoice } from './revenue-from-invoice'

function database(completedAt: string | null = null) {
  const insert = vi.fn(() => ({
    select: () => ({ single: async () => ({ data: { id: 'entry' } }) }),
  }))
  const invoice = {
    total: 175,
    ops_invoice_line_items: [],
    ops_appointments: {
      id: 'appointment',
      appointment_date: '2026-12-03',
      kind: 'service',
      start_time: '09:00:00',
      end_time: '11:00:00',
      quoted_total: 175,
      on_my_way_at: '2026-12-03T16:00:00Z',
      completed_at: completedAt,
      ops_appointment_line_items: [],
    },
  }
  const db = {
    from: (table: string) =>
      table === 'revenue_entries'
        ? {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null }) }),
            }),
            insert,
          }
        : {
            select: () => ({
              eq: () => ({ single: async () => ({ data: invoice }) }),
            }),
          },
  }
  return { db: db as never, insert, invoice }
}

describe('recordRevenueFromOpsInvoice job duration', () => {
  it('uses the finishing request timestamp before completion is persisted, counting OMW time once', async () => {
    const { db, insert } = database()
    await recordRevenueFromOpsInvoice(db, {
      invoiceId: 'invoice',
      userId: 'user',
      driveMinutes: 120,
      completedAt: '2026-12-03T18:00:00Z',
    })
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        hours_worked: 2,
        drive_minutes: null,
      }),
    )
  })

  it('preserves a previously recorded finish time when stats are entered later', async () => {
    const { db, insert } = database('2026-12-03T17:30:00Z')
    await recordRevenueFromOpsInvoice(db, {
      invoiceId: 'invoice',
      userId: 'user',
      driveMinutes: 120,
      completedAt: '2026-12-04T18:00:00Z',
    })
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        hours_worked: 1.5,
        drive_minutes: null,
      }),
    )
  })

  it('retains the explicit multi-visit restoration duration override', async () => {
    const { db, insert } = database()
    await recordRevenueFromOpsInvoice(db, {
      invoiceId: 'invoice',
      userId: 'user',
      driveMinutes: 120,
      hoursWorkedOverride: 14.5,
      completedAt: '2026-12-03T18:00:00Z',
    })
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        hours_worked: 14.5,
        drive_minutes: null,
      }),
    )
  })

  it('keeps slot plus separate travel when no finish event or complete wall clock is available', async () => {
    const { db, insert } = database()
    await recordRevenueFromOpsInvoice(db, {
      invoiceId: 'invoice',
      userId: 'user',
      driveMinutes: 15,
    })
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        hours_worked: 2,
        drive_minutes: 15,
      }),
    )
  })
})
