import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  getProject: vi.fn(),
  jobInputs: vi.fn(),
  update: vi.fn(),
  finishedVideo: vi.fn(),
  listFiles: vi.fn(),
  bucket: vi.fn(),
  sign: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.requireRole }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ storage: { from: mocks.bucket } }),
}))
vi.mock('@/lib/daily-edit/store', () => ({
  getStudioEdit: mocks.getProject,
  dailyEditInputs: mocks.jobInputs,
  updateDailyEdit: mocks.update,
}))
vi.mock('@/lib/publishing/finished-video', () => ({
  findFinishedVideo: mocks.finishedVideo,
}))
vi.mock('@/lib/daily-edit/studio', () => ({
  studioFiles: mocks.listFiles,
  createStudioProject: vi.fn(),
  prepareStudioUpload: vi.fn(),
}))
import { GET, POST } from './route'

const project = 'e8e2db47-a971-478f-b56e-f178f4005a28'
const file = '329491ea-a0ff-412d-91a4-4003075efe4a-rug.jpg'
const date = '2026-12-10'
const job = '0489d3f5-e9bc-46c9-a921-45ba32fb8a3c'
const capture = {
  appointmentId: job,
  permissionAt: '2026-12-10T02:00:00Z',
  file,
  kind: 'photo',
}
const signUrl = 'https://storage.example.test/private/test.jpg'

function preview(object = file) {
  const query = new URLSearchParams({ project, file: object })
  return GET(
    new Request(
      `https://test.example/api/admin/marketing/content-studio?${query}`,
    ),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireRole.mockResolvedValue({ role: 'marketing' })
  mocks.getProject.mockResolvedValue({ id: project })
  mocks.listFiles.mockResolvedValue([{ file }])
  mocks.bucket.mockReturnValue({ createSignedUrl: mocks.sign })
  mocks.sign.mockResolvedValue({ data: { signedUrl: signUrl }, error: null })
})

describe('Content Studio source preview', () => {
  it('redirects an authorized editor to a temporary URL for the exact project file', async () => {
    const response = await preview()
    expect(response.status).toBe(307)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get('location')).toBe(signUrl)
    expect(mocks.bucket).toHaveBeenCalledWith('content-studio-inputs')
    expect(mocks.sign).toHaveBeenCalledWith(`${project}/${file}`, 300)
  })

  it('never signs an unrelated object or responds with private media to an unauthorized caller', async () => {
    expect((await preview('../another-project/video.mov')).status).toBe(404)
    mocks.requireRole.mockRejectedValueOnce(new Error('Not authorized'))
    expect((await preview()).status).toBe(403)
    expect(mocks.sign).not.toHaveBeenCalled()
  })
})

it('uses a cleared job photo alongside project uploads and stops signing after clearance is withdrawn', async () => {
  mocks.getProject.mockResolvedValue({
    id: project,
    studio_service_dates: [date],
  })
  mocks.jobInputs.mockResolvedValue([{ sources: [capture], note: 'Job notes' }])
  const jobRef = `job:${job}:${file}`
  expect((await preview(file)).status).toBe(307)
  expect((await preview(jobRef)).status).toBe(307)
  expect(mocks.jobInputs).toHaveBeenCalledWith(expect.anything(), date)
  expect(mocks.bucket).toHaveBeenLastCalledWith('job-capture')
  expect(mocks.sign).toHaveBeenLastCalledWith(`${job}/${file}`, 300)
  mocks.jobInputs.mockResolvedValue([])
  mocks.sign.mockClear()
  expect((await preview(jobRef)).status).toBe(404)
  expect(mocks.sign).not.toHaveBeenCalled()
})

function command(action: string, fields: object = {}) {
  return POST(
    new Request('https://test.example/api/admin/marketing/content-studio', {
      method: 'POST',
      body: JSON.stringify({ action, project, ...fields }),
    }),
  )
}

it('attaches a service day to the same project only when there is cleared media', async () => {
  const row = { id: project, studio_service_dates: ['2026-12-09'] }
  mocks.getProject.mockResolvedValue(row)
  mocks.jobInputs.mockResolvedValue([])
  expect((await command('attach-job-footage', { date })).status).toBe(409)
  expect(mocks.update).not.toHaveBeenCalled()
  mocks.jobInputs.mockResolvedValue([{ sources: [capture] }])
  mocks.update.mockResolvedValue(row)
  expect((await command('attach-job-footage', { date })).status).toBe(200)
  expect(mocks.update).toHaveBeenCalledWith(expect.anything(), row, {
    studio_service_dates: ['2026-12-09', date],
  })
})

it('allows only an owner or admin to trash and restore a project and guards active renders', async () => {
  expect((await command('trash')).status).toBe(403)
  mocks.requireRole.mockResolvedValue({ role: 'owner' })
  mocks.getProject.mockResolvedValueOnce({ id: project, status: 'queued' })
  expect((await command('trash')).status).toBe(409)
  expect(mocks.update).not.toHaveBeenCalled()
  mocks.update.mockResolvedValue({ id: project })
  expect((await command('trash')).status).toBe(200)
  expect(mocks.update).toHaveBeenLastCalledWith(
    expect.anything(),
    { id: project },
    {
      studio_deleted_at: expect.any(String),
    },
  )
  const trashed = { id: project, studio_deleted_at: '2026-12-11T00:00:00Z' }
  mocks.getProject.mockResolvedValue(trashed)
  expect((await command('restore')).status).toBe(200)
  expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), trashed, {
    studio_deleted_at: null,
  })
})

it('signs only a verified finished export for download', async () => {
  const request = () =>
    new Request(
      'https://test.example/api/admin/marketing/content-studio?finished=finished-key&download=1',
    )
  mocks.finishedVideo.mockResolvedValueOnce(null)
  expect((await GET(request())).status).toBe(404)
  expect(mocks.sign).not.toHaveBeenCalled()
  mocks.finishedVideo.mockResolvedValue({
    artifact: 'verified/path.mp4',
    title: 'Example',
  })
  expect((await GET(request())).status).toBe(307)
  expect(mocks.sign).toHaveBeenCalledWith('verified/path.mp4', 900, {
    download: 'Example.mp4',
  })
})
