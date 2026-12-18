// @vitest-environment node
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  checkAssigned: vi.fn(),
  db: vi.fn(),
  from: vi.fn(),
  bucket: vi.fn(),
  permission: vi.fn(),
  info: vi.fn(),
  signUpload: vi.fn(),
  signView: vi.fn(),
  upsert: vi.fn(),
}))

vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/lib/ops/tech-job-access', () => ({
  assertTechAppointmentAccess: mocks.checkAssigned,
}))
vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.db }))

import { GET, PATCH, POST } from './route'

const appointment = '39a41338-9e55-42bd-b90d-314910abfd24'
const uploadId = '188bf9c5-491f-4bd0-8c90-74dcc41cc7ac'
const name = uploadId + '-Clean-pass.mov'
const path = appointment + '/' + name
const context = { params: Promise.resolve({ id: appointment }) }
const request = (method: string, suffix = '', body?: Record<string, unknown>) =>
  new NextRequest('https://app.example/api/ops/capture' + suffix, {
    method,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
const body = {
  uploadId,
  fileName: 'Clean pass.MOV',
  mimeType: '',
  bytes: 7012345,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://adminproject.supabase.co')
  mocks.access.mockResolvedValue({ id: 'staff-a', role: 'owner' })
  mocks.checkAssigned.mockResolvedValue(undefined)
  mocks.bucket.mockReturnValue({
    info: mocks.info,
    createSignedUploadUrl: mocks.signUpload,
    createSignedUrl: mocks.signView,
  })
  mocks.info.mockResolvedValue({ data: null, error: { status: 404 } })
  mocks.signUpload.mockResolvedValue({
    data: { path, token: 'signed-token' },
    error: null,
  })
  mocks.signView.mockResolvedValue({
    data: { signedUrl: 'https://storage.example/private.mov' },
    error: null,
  })
  mocks.permission.mockResolvedValue({ data: null, error: null })
  mocks.upsert.mockResolvedValue({ error: null })
  mocks.from.mockImplementation((table) => ({
    select: () => ({
      eq: () => ({
        maybeSingle:
          table === 'ops_appointments'
            ? vi
                .fn()
                .mockResolvedValue({ data: { id: appointment }, error: null })
            : mocks.permission,
      }),
    }),
    upsert: mocks.upsert,
  }))
  mocks.db.mockReturnValue({
    from: mocks.from,
    storage: { from: mocks.bucket },
  })
})

describe('private job capture', () => {
  it('signs a private MOV upload scoped to the assigned appointment', async () => {
    mocks.access.mockResolvedValue({ id: 'staff-a', role: 'tech' })
    const response = await POST(request('POST', '', body), context)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      path,
      token: 'signed-token',
      mime: 'video/quicktime',
      uploadUrl:
        'https://adminproject.storage.supabase.co/storage/v1/upload/resumable/sign',
    })
    expect(mocks.checkAssigned).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ role: 'tech' }),
      appointment,
    )
    expect(mocks.bucket).toHaveBeenCalledWith('job-capture')
    expect(mocks.signUpload).toHaveBeenCalledWith(path)
  })

  it('signs large phone clips through 1 GB and rejects larger videos and oversized photos', async () => {
    mocks.access.mockResolvedValue({ id: 'staff-a', role: 'tech' })
    const post = (bytes: number, mimeType: string) =>
      POST(request('POST', '', { ...body, bytes, mimeType }), context)
    expect((await post(300_000_000, 'video/quicktime')).status).toBe(200)
    expect((await post(1_000_000_000, 'video/mp4')).status).toBe(200)
    const oversized = await post(1_000_000_001, 'video/mp4')
    expect(oversized.status).toBe(400)
    expect((await oversized.json()).error).toContain('1 GB')
    expect((await post(50_000_001, 'image/jpeg')).status).toBe(400)
    expect((await post(0, 'video/mp4')).status).toBe(400)
    expect(mocks.signUpload).toHaveBeenCalledTimes(2)
  })

  it('recovers an already saved upload using the same file path and size', async () => {
    mocks.info.mockResolvedValue({ data: { size: body.bytes }, error: null })
    const response = await POST(request('POST', '', body), context)
    expect(await response.json()).toEqual({ alreadyUploaded: true })
    expect(mocks.signUpload).not.toHaveBeenCalled()
  })

  it('rejects unsupported files and technicians assigned to a different job', async () => {
    const invalid = await POST(
      request('POST', '', { ...body, mimeType: 'text/html' }),
      context,
    )
    expect(invalid.status).toBe(400)
    mocks.checkAssigned.mockRejectedValueOnce(new Error('Not authorized'))
    const unassigned = await POST(request('POST', '', body), context)
    expect(unassigned.status).toBe(403)
    expect(mocks.signUpload).not.toHaveBeenCalled()
  })

  it('keeps internal viewing separate from the office-only, permission-gated handoff', async () => {
    const view = await GET(request('GET', '?view=' + name), context)
    const held = await GET(request('GET', '?download=' + name), context)
    expect(view.status).toBe(307)
    expect(held.status).toBe(403)
    mocks.permission.mockResolvedValue({
      data: { confirmed_at: '2026-12-03T12:00:00Z' },
      error: null,
    })
    mocks.access.mockResolvedValueOnce({ id: 'staff-a', role: 'tech' })
    const tech = await GET(request('GET', '?download=' + name), context)
    const confirmed = await GET(request('GET', '?download=' + name), context)
    expect(tech.status).toBe(403)
    expect(confirmed.status).toBe(307)
    expect(confirmed.headers.get('cache-control')).toBe('private, no-store')
    expect(mocks.signView).toHaveBeenLastCalledWith(path, 900, {
      download: 'Clean-pass.mov',
    })
  })

  it('records the staff confirmation against the appointment', async () => {
    const response = await PATCH(
      request('PATCH', '', { confirmed: true }),
      context,
    )
    expect(response.status).toBe(200)
    expect(mocks.upsert).toHaveBeenCalledWith({
      appointment_id: appointment,
      confirmed_at: expect.any(String),
      confirmed_by: 'staff-a',
    })
  })
})
