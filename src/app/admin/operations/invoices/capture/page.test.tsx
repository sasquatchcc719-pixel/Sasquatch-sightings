import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  from: vi.fn(),
  media: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ from: mocks.from }),
}))
vi.mock('@/lib/ops/job-capture.server', () => ({
  JOB_CAPTURE_OFFICE_ROLES: ['admin', 'owner', 'dispatcher', 'marketing'],
  loadJobCaptureMedia: mocks.media,
}))

import DailyCapturePage from './page'

it('groups by service date and offers downloads only for permission-confirmed captures', async () => {
  const date = '2026-12-03'
  const other = '2026-12-04'
  let selectedDate: string | undefined
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn((column, value) => {
      if (column === 'appointment_date') selectedDate = value
      return query
    }),
    order: vi.fn().mockReturnThis(),
    then: (resolve: (value: unknown) => unknown) =>
      resolve({
        error: null,
        data: [
          {
            day: date,
            id: 'confirmed',
            number: 10,
            confirmed: true,
            note: 'The grout was visibly lighter.',
          },
          { day: date, id: 'held', number: 20, confirmed: false, note: '' },
          { day: other, id: 'next-day', number: 30, confirmed: true, note: '' },
        ]
          .filter(({ day }) => day === selectedDate)
          .map((job) => ({
            id: job.id,
            start_time: '11:30:00',
            ops_invoices: [
              { id: job.id + '-invoice', invoice_number: job.number },
            ],
            ops_job_field_notes: { note: job.note },
            ops_job_capture_permissions: job.confirmed
              ? { confirmed_at: date }
              : null,
          })),
      }),
  }
  mocks.access.mockResolvedValue({ role: 'owner' })
  mocks.from.mockReturnValue(query)
  mocks.media.mockImplementation(async (_db, id) => [
    {
      name: id + '.mov',
      label: id + '.mov',
      kind: 'video',
      createdAt: '2026-12-04T09:00:00Z',
    },
  ])

  const result = await DailyCapturePage({
    searchParams: Promise.resolve({ date }),
  })
  const html = renderToStaticMarkup(result)
  expect(mocks.access).toHaveBeenCalledWith([
    'admin',
    'owner',
    'dispatcher',
    'marketing',
  ])
  expect(query.eq).toHaveBeenCalledWith('appointment_date', date)
  expect(html).toContain('The grout was visibly lighter.')
  expect(html).toContain(`/admin/marketing/content-studio?date=${date}`)
  expect(html).not.toContain('Music library')
  expect(html).toContain('download=confirmed.mov')
  expect(html).toContain('Held for customer permission')
  expect(html).not.toContain('download=held.mov')
  expect(html).not.toContain('next-day.mov')
  expect(query.select.mock.calls[0]?.[0]).not.toMatch(
    /ops_customers|ops_job_photos/,
  )
})
