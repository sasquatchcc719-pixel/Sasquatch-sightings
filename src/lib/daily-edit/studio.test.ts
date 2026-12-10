import { describe, expect, it, vi } from 'vitest'
import { preparePublishingDraft } from '@/lib/publishing/queue'
import { queueDailyEdit } from './queue'
import { validatePlan } from './planner'
import { createStudioProject, prepareStudioUpload, studioFiles } from './studio'
import { editSourcesStillCleared, type EditDb, type EditRow } from './store'
import { editSelection, studioInputsBucket } from './studio-shared'

const projectId = 'e8e2db47-a971-478f-b56e-f178f4005a28'
const otherId = '329491ea-a0ff-412d-91a4-4003075efe4a'
const revision = 'c1c0553a-d32e-41c8-bfb0-bcdbc19054a1'
const objectName = `${revision}-photo.jpg`
const source = { projectId, file: objectName, kind: 'photo' as const }

function fixture() {
  const row: EditRow = {
    id: projectId,
    service_date: null,
    project_title: 'Rug cleaning',
    revision,
    version: 0,
    status: 'held',
    requested_by: otherId,
    requested_at: '2026-12-10T19:00:00Z',
    claim_expires_at: null,
    revision_note: null,
    layout_override: null,
    remove_music: false,
    music_slot: null,
    plan: null,
    sources: [source],
    artifact: null,
    message: null,
    approved_at: null,
    approved_by: null,
    posts: {},
  }
  const list = vi.fn().mockResolvedValue({
    data: [
      {
        name: objectName,
        id: revision,
        metadata: { mimetype: 'image/jpeg', size: 15000 },
      },
    ],
    error: null,
  })
  const createSignedUploadUrl = vi.fn().mockResolvedValue({
    data: { signedUrl: 'https://private.example.test/upload' },
    error: null,
  })
  const bucket = vi.fn(() => ({ list, createSignedUploadUrl }))
  const query = {
    is: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: row, error: null }),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  }
  const db = {
    from: () => query,
    storage: { from: bucket },
  } as unknown as EditDb
  return { db, row, query, list, bucket, createSignedUploadUrl }
}

describe('Content Studio projects', () => {
  it('accepts exactly one source selector', () => {
    expect(
      editSelection.safeParse({ date: '2026-12-10', project: projectId })
        .success,
    ).toBe(false)
    expect(editSelection.safeParse({}).success).toBe(false)
    expect(editSelection.parse({ project: projectId }).project).toBe(projectId)
  })

  it('creates a private named project and queues verified photos by project ID and version', async () => {
    const { db, row, query, list } = fixture()
    await createStudioProject(db, '  Rug cleaning  ', otherId)
    expect(query.insert).toHaveBeenCalledWith({
      project_title: 'Rug cleaning',
      requested_by: otherId,
      status: 'held',
    })
    const first = await queueDailyEdit(
      db,
      null,
      otherId,
      row,
      'Show how the rug is cleaned',
    )
    expect(first.revision).not.toBe(revision)
    expect(query.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'queued',
        version: 1,
        approved_by: null,
        revision_note: 'Show how the rug is cleaned',
      }),
    )
    expect(query.eq.mock.calls).toEqual([
      ['id', projectId],
      ['version', 0],
    ])
    expect(query.is).toHaveBeenCalledWith('service_date', null)
    list.mockResolvedValueOnce({ data: [], error: null })
    expect((await queueDailyEdit(db, null, otherId, row)).error).toMatch(
      /Add a video or photo/,
    )
  })

  it('queues a manual private cut in the exact order without requiring a story', async () => {
    const { db, row, query } = fixture()
    const shots = [
      { file: objectName, start: 2, end: 5 },
      { file: objectName, start: 0, end: 2 },
    ]
    expect(
      (await queueDailyEdit(db, null, otherId, row, null, shots)).revision,
    ).toBeDefined()
    const patch = query.update.mock.calls[0][0]
    expect(patch).toMatchObject({
      remove_music: true,
      approved_by: null,
      status: 'queued',
      sources: [source],
      plan: {
        manual: true,
        decision: 'video',
        hook: '',
        takeaway: '',
        caption: '',
        shots: [
          { asset: 0, start: 2, end: 5 },
          { asset: 0, start: 0, end: 2 },
        ],
      },
    })
    const assets = [
      {
        kind: 'video' as const,
        duration: 6,
        path: 'synthetic.mp4',
        portrait: true,
        hdr: false,
      },
    ]
    expect(validatePlan(patch.plan, assets).shots).toEqual(patch.plan.shots)
    expect(() =>
      validatePlan({ ...patch.plan, manual: undefined }, assets),
    ).toThrow(/missing its story/)
  })

  it('rejects manual cuts using files outside the project or too little footage', async () => {
    const { db, row, query } = fixture()
    expect(
      (
        await queueDailyEdit(db, null, otherId, row, null, [
          { file: 'other-project.mp4', start: 0, end: 5 },
        ])
      ).error,
    ).toMatch(/from this project/)
    expect(
      (
        await queueDailyEdit(db, null, otherId, row, null, [
          { file: objectName, start: 0, end: 2 },
        ])
      ).error,
    ).toMatch(/between 4 and/)
    expect(query.update).not.toHaveBeenCalled()
  })

  it('signs non-overwriting uploads in only the requested project and checks their actual media metadata', async () => {
    const { db, row, bucket, list, createSignedUploadUrl } = fixture()
    expect(
      await prepareStudioUpload(db, row, { name: 'photo.jpg', bytes: 15000 }),
    ).toMatchObject({
      method: 'PUT',
      contentType: 'image/jpeg',
    })
    expect(bucket).toHaveBeenCalledWith(studioInputsBucket)
    expect(createSignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`^${projectId}/[a-f0-9-]{36}-photo[.]jpg$`),
      ),
      { upsert: false },
    )
    expect(
      await prepareStudioUpload(db, row, { name: 'photo.svg', bytes: 15000 }),
    ).toBeNull()
    expect(await editSourcesStillCleared(db, row)).toBe(true)
    expect(
      await editSourcesStillCleared(db, row, [
        { ...source, projectId: otherId },
      ]),
    ).toBe(false)
    list.mockResolvedValueOnce({
      data: [
        {
          name: objectName,
          id: revision,
          metadata: { mimetype: 'image/png', size: 15000 },
        },
      ],
      error: null,
    })
    expect(await studioFiles(db, projectId)).toEqual([])
  })

  it('requires an exact approved custom edit revision to prepare a channel draft', async () => {
    const { db, row, query } = fixture()
    const input = {
      studioProject: projectId,
      caption: 'Rug cleaning',
      channel: 'facebook' as const,
      test: false,
    }
    await expect(preparePublishingDraft(db, input)).rejects.toThrow(
      /exact approved/,
    )
    await expect(
      preparePublishingDraft(db, { ...input, sourceRevision: revision }),
    ).rejects.toThrow(/must be approved/)
    query.maybeSingle.mockResolvedValue({
      data: {
        ...row,
        status: 'approved',
        artifact: `studio/${projectId}/${revision}/cut.mp4`,
        plan: { decision: 'video' },
      },
      error: null,
    })
    await expect(
      preparePublishingDraft(db, { ...input, sourceRevision: otherId }),
    ).rejects.toThrow(/must be approved/)
    expect(query.insert).not.toHaveBeenCalled()
  })
})
