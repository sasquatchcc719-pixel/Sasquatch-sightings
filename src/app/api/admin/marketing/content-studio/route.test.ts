import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  getProject: vi.fn(),
  listFiles: vi.fn(),
  bucket: vi.fn(),
  sign: vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.requireRole }))
vi.mock('@/supabase/server', () => ({
  createAdminClient: () => ({ storage: { from: mocks.bucket } }),
}))
vi.mock('@/lib/daily-edit/store', () => ({ getStudioEdit: mocks.getProject }))
vi.mock('@/lib/daily-edit/studio', () => ({
  studioFiles: mocks.listFiles,
  createStudioProject: vi.fn(),
  prepareStudioUpload: vi.fn(),
}))
import { GET } from './route'

const project = 'e8e2db47-a971-478f-b56e-f178f4005a28'
const file = '329491ea-a0ff-412d-91a4-4003075efe4a-rug.jpg'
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
