import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { NextRequest } from 'next/server'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AdminInvoicePage from '@/app/admin/operations/invoices/[id]/page'
import DailyCapturePage from '@/app/admin/operations/invoices/capture/page'
import TechJobPage from '@/app/tech/jobs/[id]/page'
import * as capture from '@/app/api/admin/ops/appointments/[id]/capture/route'
import * as damage from '@/app/api/admin/ops/appointments/[id]/pre-existing-damage/route'
import { GET as studioSource } from '@/app/api/admin/marketing/content-studio/route'
import { startDailyEdit } from '@/lib/daily-edit/queue'
import { DAILY_EDIT_BUCKET, type EditPlan } from '@/lib/daily-edit/shared'
import {
  DAILY_EDITS_TABLE,
  dailyEditInputs,
  sourcesStillCleared,
  type EditRow,
} from '@/lib/daily-edit/store'
import { studioProjectInputs } from '@/lib/daily-edit/studio-inputs'
import { runDailyEdit } from '@/lib/daily-edit/worker'
import {
  JOB_CAPTURE_BUCKET,
  PRE_EXISTING_DAMAGE_BUCKET,
  jobCaptureEndpoint,
  jobCaptureObjectName,
  preExistingDamageEndpoint,
} from './job-capture'

const mocks = vi.hoisted(() => ({
  db: vi.fn(),
  access: vi.fn(),
  techAppointment: vi.fn(),
  tusUpload: vi.fn(),
  plan: vi.fn(),
  router: { refresh: vi.fn(), push: vi.fn(), prefetch: vi.fn() },
}))

vi.mock('@/supabase/server', () => ({ createAdminClient: mocks.db }))
vi.mock('@/lib/auth', () => ({ requireAnyRole: mocks.access }))
vi.mock('@/lib/tech/appointments', () => ({
  getTechAppointmentForAccess: mocks.techAppointment,
}))
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }))
vi.mock('@/lib/daily-edit/planner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/daily-edit/planner')>()),
  makePlan: mocks.plan,
}))
vi.mock('tus-js-client', () => ({
  Upload: class {
    constructor(
      private file: File,
      private options: {
        metadata: {
          bucketName: string
          objectName: string
          contentType: string
        }
        headers: Record<string, string>
        onSuccess: () => void
        onError: (error: Error) => void
      },
    ) {}
    async findPreviousUploads() {
      return []
    }
    start() {
      try {
        mocks.tusUpload(this.file, this.options)
        this.options.onSuccess()
      } catch (error) {
        this.options.onError(error as Error)
      }
    }
  },
}))

const date = '2026-12-15'
const appointment = '39a41338-9e55-42bd-b90d-314910abfd24'
const otherVisit = '9dd04543-810f-4527-bfe2-d0a0df55a0fb'
const project = '69b80025-f2f5-470e-b5a1-556f14938c38'
const invoice = 'test-invoice'
const clip = jobCaptureObjectName(
  '188bf9c5-491f-4bd0-8c90-74dcc41cc7ac',
  'Process clip.mp4',
  'video/mp4',
)
const uploadId = '188bf9c5-491f-4bd0-8c90-74dcc41cc7ac'
const still = jobCaptureObjectName(uploadId, 'Existing mark.png', 'image/png')
const pathFor = (name: string) => `${appointment}/${name}`
const ctx = { params: Promise.resolve({ id: appointment }) }
const jobNote = 'The second cleaning pass lifted the soil.'
const listingDate = `${date}T19:00:00.000Z`
const sampleUpload = {
  uploadId,
  fileName: 'Existing mark.png',
  mimeType: 'image/png',
  bytes: 64,
}
const request = (method: string, endpoint: string, body?: unknown) =>
  new NextRequest(new URL(endpoint, 'https://app.example.test'), {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

type StoredObject = { mime: string; bytes: Uint8Array }
let files: Map<string, Map<string, StoredObject>>
let role: string
let permissionAt: string | null
let draft: EditRow | null
let image: Buffer
let signView: ReturnType<typeof vi.fn>
let fromBucket: ReturnType<typeof vi.fn>
let clientFetch: ReturnType<typeof vi.fn>

function setupStorage() {
  return vi.fn((bucket: string) => {
    if (!files.has(bucket)) files.set(bucket, new Map())
    const objects = files.get(bucket)!
    return {
      async list(prefix: string) {
        const data = Array.from(objects, ([key, object]) => ({
          id: key,
          name: key.slice(prefix.length + 1),
          created_at: listingDate,
          metadata: { mimetype: object.mime, size: object.bytes.length },
        })).filter(({ id }) => id.startsWith(prefix + '/'))
        return { data, error: null }
      },
      async info(key: string) {
        const object = objects.get(key)
        return object
          ? { data: { size: object.bytes.length }, error: null }
          : { data: null, error: { status: 404 } }
      },
      async createSignedUploadUrl(path: string) {
        return { data: { path, token: `${bucket}/${path}` }, error: null }
      },
      createSignedUrl: (path: string) => signView(bucket, path),
      download: (path: string) => ({
        async asStream() {
          const object = objects.get(path)
          return object
            ? {
                data: new Response(Buffer.from(object.bytes)).body,
                error: null,
              }
            : { data: null, error: { statusCode: '404' } }
        },
      }),
      async upload(
        path: string,
        bytes: Uint8Array,
        options: { contentType: string },
      ) {
        objects.set(path, { bytes, mime: options.contentType })
        return { error: null }
      },
      async remove(paths: string[]) {
        for (const path of paths) objects.delete(path)
        return { error: null }
      },
    }
  })
}

function fixtureQuery(table: string) {
  const equals = new Map<string, string>()
  let patch: Partial<EditRow> | undefined
  const job = () => ({
    id: appointment,
    start_time: '11:00:00',
    ops_invoices: { id: invoice, invoice_number: 15 },
    ops_job_field_notes: { note: jobNote },
    ops_job_capture_permissions: { confirmed_at: permissionAt },
  })
  const query = {
    select: () => query,
    order: () => query,
    in: () => query,
    is: () => query,
    not: () => query,
    eq: (key: string, value: string) => {
      equals.set(key, value)
      return query
    },
    then: (resolve: (value: { data: unknown; error: null }) => unknown) => {
      if (table !== 'ops_appointments') throw new Error('Unexpected list query')
      return resolve({ data: [job()], error: null })
    },
    async maybeSingle() {
      let data: unknown = null
      if (table === 'ops_appointments') {
        if (
          [appointment, otherVisit].includes(equals.get('id') ?? '') &&
          (equals.get('assigned_staff_user_id') === undefined ||
            (equals.get('id') === appointment &&
              equals.get('assigned_staff_user_id') === 'staff-a'))
        )
          data = { ...job(), id: equals.get('id') }
      } else if (table === 'ops_job_capture_permissions') {
        data = { confirmed_at: permissionAt }
      } else if (table === DAILY_EDITS_TABLE) {
        if (equals.get('id') === project) {
          data = { id: project, studio_service_dates: [date] }
        } else {
          if (patch && draft) draft = { ...draft, ...patch }
          data = draft
        }
      }
      return { data, error: null }
    },
    async upsert(input: { confirmed_at: string | null }) {
      if (table !== 'ops_job_capture_permissions')
        throw new Error('Unexpected upsert')
      permissionAt = input.confirmed_at
      return { error: null }
    },
    async insert(input: EditRow) {
      if (table !== DAILY_EDITS_TABLE) throw new Error('Unexpected insert')
      draft = { ...input, version: 1, posts: {} }
      return { error: null }
    },
    update(input: Partial<EditRow>) {
      patch = input
      return query
    },
  }
  return query
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://storage.example.test')
  vi.stubEnv('SIGHTINGS_NANO_BANANA_API_KEY', '')
  role = 'tech'
  permissionAt = null
  draft = null
  image = await sharp({
    create: { width: 24, height: 24, channels: 3, background: '#963a3a' },
  })
    .png()
    .toBuffer()
  files = new Map()
  fromBucket = setupStorage()
  mocks.db.mockReturnValue({
    from: fixtureQuery,
    storage: { from: fromBucket },
  })
  mocks.access.mockImplementation(async (roles: string[]) => {
    if (!roles.includes(role)) throw new Error('Not authorized')
    return { role, id: 'actor', staff: { id: 'staff-a' } }
  })
  mocks.techAppointment.mockResolvedValue({
    id: appointment,
    appointmentDate: date,
    customerName: 'Synthetic visit',
    status: 'booked',
    address: null,
    hidePricing: true,
    invoice: null,
    lineItems: [],
    fiberChecks: [],
    photos: [],
  })
  mocks.tusUpload.mockImplementation((file, { metadata, headers }) => {
    const { bucketName, objectName, contentType } = metadata
    expect(headers['x-signature']).toBe(`${bucketName}/${objectName}`)
    files.get(bucketName)!.set(objectName, {
      mime: contentType,
      bytes: new Uint8Array(file.size),
    })
  })
  signView = vi.fn((bucket: string, path: string) => {
    const data = files.get(bucket)?.has(path)
      ? { signedUrl: `https://storage.example.test/${bucket}/${path}` }
      : null
    return { data, error: data ? null : { status: 404 } }
  })

  clientFetch = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'https://app.example.test')
    if (parsed.hostname === 'storage.example.test') {
      for (const [bucket, objects] of files) {
        const prefix = `/${bucket}/`
        if (!parsed.pathname.startsWith(prefix)) continue
        const object = objects.get(parsed.pathname.slice(prefix.length))
        if (object) return new Response(Buffer.from(object.bytes))
      }
      return new Response(null, { status: 404 })
    }
    if (parsed.pathname === preExistingDamageEndpoint(appointment)) {
      const req = new NextRequest(parsed, {
        method: init?.method,
        body: init?.body,
      })
      if (req.method === 'POST') return damage.POST(req, ctx)
      if (req.method === 'DELETE') return damage.DELETE(req, ctx)
      return damage.GET(req, ctx)
    }
    if (parsed.pathname === jobCaptureEndpoint(appointment)) {
      const req = new NextRequest(parsed, {
        method: init?.method,
        body: init?.body,
      })
      if (req.method === 'POST') return capture.POST(req, ctx)
      return capture.GET(req, ctx)
    }
    if (parsed.pathname === `/api/admin/ops/invoices/${invoice}`) {
      return Response.json({
        invoice: {
          id: invoice,
          status: 'pending',
          payment_status: 'unpaid',
          created_at: listingDate,
          ops_appointments: {
            id: appointment,
            appointment_date: date,
            start_time: '11:00:00',
            end_time: '12:00:00',
            ops_job_photos: [],
          },
        },
      })
    }
    if (parsed.pathname.endsWith('/fiber-check'))
      return Response.json({ lines: [], checks: [], allowed: true })
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', clientFetch)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function confirmPermission() {
  role = 'owner'
  const response = await capture.PATCH(
    request('PATCH', jobCaptureEndpoint(appointment), { confirmed: true }),
    ctx,
  )
  expect(response.status).toBe(200)
}

function saveSyntheticFile(
  bucket: string,
  path: string,
  mime: string,
  bytes: Uint8Array,
) {
  const storage = fromBucket(bucket)
  return storage.upload(path, bytes, { contentType: mime })
}

it('keeps a mobile damage upload private on a cleared job with an eligible process clip', async () => {
  const tech = render(await TechJobPage(ctx))
  const damageHeading = await screen.findByRole('heading', {
    name: 'Pre-existing damage',
  })
  expect(await screen.findByText('No damage photos added.')).toBeVisible()
  const damageSection = damageHeading.closest('section')!
  const captureHeading = screen.getByRole('heading', { name: 'Photos & video' })
  const captureSection = captureHeading.closest('section')!
  const damagePicker =
    damageSection.querySelector<HTMLInputElement>('input[type=file]')!
  const capturePicker =
    captureSection.querySelector<HTMLInputElement>('input[type=file]')!
  expect(damagePicker.accept).toContain('image/heic')
  expect(damagePicker.accept).not.toContain('video/')
  expect(capturePicker.accept).toContain('video/mp4')
  fireEvent.change(damagePicker, {
    target: {
      files: [
        new File([new Uint8Array(image)], 'Existing mark.png', {
          type: 'image/png',
        }),
      ],
    },
  })
  const damageLink = await within(damageSection).findByRole('link', {
    name: 'Existing-mark.png',
  })
  fireEvent.change(capturePicker, {
    target: {
      files: [
        new File(['synthetic clip'], 'Process clip.mp4', { type: 'video/mp4' }),
      ],
    },
  })
  await within(captureSection).findByRole('link', { name: 'Process-clip.mp4' })
  const damageHref = damageLink.getAttribute('href')!
  const damageName = new URL(
    damageHref,
    'https://app.example.test',
  ).searchParams.get('view')!
  const captureName = [...files.get(JOB_CAPTURE_BUCKET)!.keys()][0].split(
    '/',
  )[1]
  expect(damageHref).toBe(
    `${preExistingDamageEndpoint(appointment)}?view=${damageName}`,
  )
  expect(files.get(PRE_EXISTING_DAMAGE_BUCKET)!.has(pathFor(damageName))).toBe(
    true,
  )
  expect(files.get(JOB_CAPTURE_BUCKET)!.has(pathFor(damageName))).toBe(false)
  tech.unmount()

  await confirmPermission()
  const admin = render(
    <QueryClientProvider client={new QueryClient()}>
      {await AdminInvoicePage({ params: Promise.resolve({ id: invoice }) })}
    </QueryClientProvider>,
  )
  expect(
    await screen.findByRole('link', { name: 'Existing-mark.png' }),
  ).toHaveAttribute('href', damageHref)
  expect(screen.getByRole('heading', { name: 'Job capture' })).toBeVisible()
  expect(
    await screen.findByRole('checkbox', { name: /Customer permission/ }),
  ).toBeChecked()
  admin.unmount()

  mocks.techAppointment.mockResolvedValueOnce({
    id: appointment,
    hidePricing: false,
    invoice: { id: invoice },
  })
  role = 'tech'
  const techInvoice = render(await TechJobPage(ctx))
  expect(
    await screen.findByRole('link', { name: 'Existing-mark.png' }),
  ).toBeVisible()
  techInvoice.unmount()

  role = 'marketing'
  render(await DailyCapturePage({ searchParams: Promise.resolve({ date }) }))
  expect(
    screen.getByRole('link', { name: 'Download Process-clip.mp4' }),
  ).toBeVisible()
  expect(screen.queryByText(/Existing-mark/)).toBeNull()
  expect(screen.getByText(jobNote)).toBeVisible()

  const db = mocks.db()
  const [job] = await dailyEditInputs(db, date)
  expect(job).toEqual({
    note: jobNote,
    sources: [
      {
        appointmentId: appointment,
        permissionAt,
        file: captureName,
        kind: 'video',
      },
    ],
  })
  expect((await startDailyEdit(db, date, 'actor')).status).toBe('queued')
  expect(await sourcesStillCleared(db, date, job.sources)).toBe(true)
  expect(
    await sourcesStillCleared(db, date, [
      {
        appointmentId: appointment,
        permissionAt: permissionAt!,
        file: damageName,
        kind: 'photo',
      },
    ]),
  ).toBe(false)
  const studio = { id: project, studio_service_dates: [date] } as EditRow
  expect(
    (await studioProjectInputs(db, studio))
      .flatMap(({ media }) => media)
      .map(({ source }) => source.file),
  ).toEqual([captureName])

  const direct = (file: string) =>
    studioSource(
      new Request(
        `https://app.example.test/api/admin/marketing/content-studio?project=${project}&file=job:${appointment}:${file}`,
      ),
    )
  expect((await direct(damageName)).status).toBe(404)
  expect((await direct(captureName)).status).toBe(307)
  expect(
    (
      await capture.GET(
        request(
          'GET',
          `${jobCaptureEndpoint(appointment)}?download=${damageName}`,
        ),
        ctx,
      )
    ).status,
  ).toBe(404)
  expect(
    signView.mock.calls.every(
      ([bucket]) => bucket !== PRE_EXISTING_DAMAGE_BUCKET,
    ),
  ).toBe(true)
})

it('scopes photo reads, tickets and removal to assigned visits and operational staff', async () => {
  const endpoint = preExistingDamageEndpoint(appointment)
  const ticket = await damage.POST(request('POST', endpoint, sampleUpload), ctx)
  expect(ticket.status).toBe(200)
  expect(await ticket.json()).toMatchObject({
    path: pathFor(still),
    token: `${PRE_EXISTING_DAMAGE_BUCKET}/${pathFor(still)}`,
  })
  expect(
    (
      await damage.POST(
        request('POST', endpoint, {
          ...sampleUpload,
          fileName: 'video.mp4',
          mimeType: 'video/mp4',
        }),
        ctx,
      )
    ).status,
  ).toBe(400)
  expect(
    (
      await damage.POST(
        request('POST', endpoint, {
          ...sampleUpload,
          bytes: 50_000_001,
        }),
        ctx,
      )
    ).status,
  ).toBe(400)
  await saveSyntheticFile(
    PRE_EXISTING_DAMAGE_BUCKET,
    pathFor(still),
    'image/png',
    image,
  )
  await saveSyntheticFile(
    PRE_EXISTING_DAMAGE_BUCKET,
    `${otherVisit}/${still}`,
    'image/png',
    image,
  )
  await saveSyntheticFile(
    JOB_CAPTURE_BUCKET,
    pathFor(still),
    'image/png',
    image,
  )
  const get = (url: string) => damage.GET(request('GET', url), ctx)
  const remove = (name: string) =>
    damage.DELETE(
      request('DELETE', `${endpoint}?file=${encodeURIComponent(name)}`),
      ctx,
    )

  const response = await get(`${endpoint}?view=${still}`)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/png')
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('location')).toBeNull()
  expect(Buffer.from(await response.arrayBuffer())).toEqual(image)
  expect((await get(`${endpoint}?download=${still}`)).status).toBe(404)
  expect((await remove(`../${otherVisit}/${still}`)).status).toBe(404)
  expect((await remove(clip)).status).toBe(404)
  const otherCtx = { params: Promise.resolve({ id: otherVisit }) }
  const otherEndpoint = preExistingDamageEndpoint(otherVisit)
  fromBucket.mockClear()
  expect(
    (
      await damage.GET(
        request('GET', `${otherEndpoint}?view=${still}`),
        otherCtx,
      )
    ).status,
  ).toBe(403)
  expect(
    (await damage.POST(request('POST', otherEndpoint, sampleUpload), otherCtx))
      .status,
  ).toBe(403)
  expect(
    (
      await damage.DELETE(
        request('DELETE', `${otherEndpoint}?file=${still}`),
        otherCtx,
      )
    ).status,
  ).toBe(403)
  for (role of ['marketing', 'partner', 'client_manager', 'anonymous']) {
    expect((await get(endpoint)).status).toBe(403)
    expect((await remove(still)).status).toBe(403)
  }
  expect(fromBucket).not.toHaveBeenCalled()
  role = 'dispatcher'
  expect((await get(`${endpoint}?view=${still}`)).status).toBe(200)
  expect((await remove(still)).status).toBe(200)
  expect((await get(`${endpoint}?view=${still}`)).status).toBe(404)
  expect(
    files.get(PRE_EXISTING_DAMAGE_BUCKET)!.has(`${otherVisit}/${still}`),
  ).toBe(true)
  expect(files.get(JOB_CAPTURE_BUCKET)!.has(pathFor(still))).toBe(true)
})

const rendererAvailable = ['ffmpeg', 'ffprobe'].every((tool) => {
  try {
    execFileSync(tool, ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})

it.runIf(rendererAvailable)(
  'renders a fresh private Daily Edit from the process clip only',
  async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'sightings-damage-fixture-'))
    try {
      const fixture = join(cwd, 'process.mp4')
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=green:s=180x320:r=30:d=3',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        fixture,
      ])
      await saveSyntheticFile(
        JOB_CAPTURE_BUCKET,
        pathFor(clip),
        'video/mp4',
        readFileSync(fixture),
      )
      await saveSyntheticFile(
        PRE_EXISTING_DAMAGE_BUCKET,
        pathFor(still),
        'image/png',
        image,
      )
      await confirmPermission()
      const db = mocks.db()
      expect((await startDailyEdit(db, date, 'actor')).status).toBe('queued')
      const plan: EditPlan = {
        decision: 'video',
        manual: true,
        layout: 'full',
        hook: '',
        takeaway: '',
        caption: '',
        reason: 'Synthetic process cut',
        track: null,
        shots: [{ asset: 0, start: 0, end: 2 }],
      }
      mocks.plan.mockResolvedValue(plan)
      await runDailyEdit(db, {
        ...draft!,
        status: 'processing',
        remove_music: true,
      })
      expect(mocks.plan.mock.calls[0]?.[1]).toEqual([
        expect.objectContaining({ kind: 'video', note: jobNote, duration: 3 }),
      ])
      expect(signView.mock.calls).toEqual([[JOB_CAPTURE_BUCKET, pathFor(clip)]])
      expect(draft).toMatchObject({
        status: 'review',
        artifact: expect.stringMatching(/\.mp4$/),
        sources: [
          {
            appointmentId: appointment,
            file: clip,
            kind: 'video',
            permissionAt,
          },
        ],
        approved_at: null,
      })
      const output = join(cwd, 'rendered.mp4')
      writeFileSync(
        output,
        files.get(DAILY_EDIT_BUCKET)!.get(draft!.artifact!)!.bytes,
      )
      expect(
        execFileSync(
          'ffprobe',
          [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            'stream=codec_name',
            '-of',
            'csv=p=0',
            output,
          ],
          { encoding: 'utf-8' },
        ).trim(),
      ).toBe('h264')
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  },
  30_000,
)
