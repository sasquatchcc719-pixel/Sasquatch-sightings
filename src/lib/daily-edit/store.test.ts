import { describe, expect, it, vi } from 'vitest'
import { draftFieldNotes, type EditDb } from './store'

describe('field notes for a private draft', () => {
  it('returns only matching cleared notes and identifies the clips they describe', async () => {
    const firstPermission = '2026-12-03T10:00:00Z'
    const secondPermission = '2026-12-03T11:00:00Z'
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        error: null,
        data: [
          {
            id: 'brush-job',
            ops_job_capture_permissions: { confirmed_at: firstPermission },
            ops_job_field_notes: { note: '  The grout released dark water.  ' },
          },
          {
            id: 'changed-job',
            ops_job_capture_permissions: { confirmed_at: firstPermission },
            ops_job_field_notes: { note: 'Permission was replaced.' },
          },
          {
            id: 'unrelated-job',
            ops_job_capture_permissions: { confirmed_at: secondPermission },
            ops_job_field_notes: { note: 'Another visit that day.' },
          },
        ],
      }),
    }
    const db = { from: vi.fn().mockReturnValue(query) } as unknown as EditDb
    const notes = await draftFieldNotes(db, {
      service_date: '2026-12-03',
      sources: [
        {
          appointmentId: 'brush-job',
          permissionAt: firstPermission,
          file: 'one.mov',
          kind: 'video',
        },
        {
          appointmentId: 'changed-job',
          permissionAt: secondPermission,
          file: 'two.mov',
          kind: 'video',
        },
      ],
      plan: {
        decision: 'video',
        layout: 'full',
        hook: 'Hook',
        takeaway: 'Close',
        caption: 'Post',
        track: null,
        reason: 'Real work',
        shots: [
          { asset: 0, start: 0, end: 2 },
          { asset: 1, start: 0, end: 2 },
          { asset: 0, start: 4, end: 6 },
        ],
      },
    })
    expect(query.eq).toHaveBeenCalledWith('appointment_date', '2026-12-03')
    expect(query.in).toHaveBeenCalledWith('id', ['brush-job', 'changed-job'])
    expect(notes).toEqual([
      { note: 'The grout released dark water.', clips: [1, 3] },
    ])
  })
})
