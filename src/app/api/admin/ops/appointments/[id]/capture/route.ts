import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import {
  isJobCaptureObjectName,
  JOB_CAPTURE_VIDEO_LIMIT,
  jobCaptureMaxBytes,
  jobCaptureMime,
} from '@/lib/ops/job-capture'
import {
  JOB_CAPTURE_OFFICE_ROLES,
  JOB_CAPTURE_URL_SECONDS,
  jobCaptureBucket,
  captureUploadRequest,
  prepareCaptureUpload,
  loadJobCaptureMedia,
} from '@/lib/ops/job-capture.server'
import { assertTechAppointmentAccess } from '@/lib/ops/tech-job-access'
import { createAdminClient } from '@/supabase/server'

type Params = { params: Promise<{ id: string }> }
type Access = Awaited<ReturnType<typeof requireAnyRole>>
type AdminClient = ReturnType<typeof createAdminClient>
const headers = { 'Cache-Control': 'private, no-store' }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers })
}

async function withCapture(
  { params }: Params,
  run: (
    supabase: AdminClient,
    appointmentId: string,
    access: Access,
  ) => Promise<NextResponse>,
) {
  try {
    const access = await requireAnyRole([...JOB_CAPTURE_OFFICE_ROLES, 'tech'])
    const { id } = await params
    if (!z.uuid().safeParse(id).success)
      return json({ error: 'Job not found' }, 404)

    const supabase = createAdminClient()
    await assertTechAppointmentAccess(supabase, access, id)
    const { data, error } = await supabase
      .from('ops_appointments')
      .select('id')
      .eq('id', id)
      .maybeSingle()
    if (error) throw error
    if (!data) return json({ error: 'Job not found' }, 404)
    return await run(supabase, id, access)
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized') {
      return json({ error: 'Job capture access required' }, 403)
    }
    console.error(
      '[job-capture]',
      error instanceof Error ? error.message : 'Request failed',
    )
    return json(
      { error: 'Could not access job capture. Please try again.' },
      500,
    )
  }
}

async function loadPermission(supabase: AdminClient, id: string) {
  const { data, error } = await supabase
    .from('ops_job_capture_permissions')
    .select('confirmed_at')
    .eq('appointment_id', id)
    .maybeSingle()
  if (error) throw error
  return data?.confirmed_at ?? null
}

export async function GET(request: NextRequest, params: Params) {
  return withCapture(params, async (supabase, id, access) => {
    const download = request.nextUrl.searchParams.get('download')
    const name = download ?? request.nextUrl.searchParams.get('view')
    if (name !== null) {
      if (!isJobCaptureObjectName(name))
        return json({ error: 'File not found' }, 404)
      if (download !== null) {
        if (access.role === 'tech')
          return json({ error: 'Office access required' }, 403)
        if (!(await loadPermission(supabase, id))) {
          return json(
            { error: 'Customer permission is required for the daily edit' },
            403,
          )
        }
      }

      const { data, error } = await jobCaptureBucket(supabase).createSignedUrl(
        `${id}/${name}`,
        JOB_CAPTURE_URL_SECONDS,
        download === null ? undefined : { download: name.slice(37) },
      )
      if (error) return json({ error: 'Could not open this file' }, 404)
      return NextResponse.redirect(data.signedUrl, { headers })
    }

    const [media, permissionAt] = await Promise.all([
      loadJobCaptureMedia(supabase, id),
      loadPermission(supabase, id),
    ])
    return json({ media, permissionAt })
  })
}

export async function POST(request: NextRequest, params: Params) {
  return withCapture(params, async (supabase, id) => {
    const input = captureUploadRequest.safeParse(
      await request.json().catch(() => null),
    )
    if (!input.success)
      return json(
        {
          error: `Choose a photo up to 50 MB or a video up to ${JOB_CAPTURE_VIDEO_LIMIT}`,
        },
        400,
      )
    const { fileName, mimeType, bytes } = input.data
    const mime = jobCaptureMime(fileName, mimeType)
    if (!mime)
      return json({ error: 'This photo or video format is unsupported' }, 400)
    if (bytes > jobCaptureMaxBytes(mime)) {
      return json({ error: 'Photos must be 50 MB or smaller' }, 400)
    }

    const ticket = await prepareCaptureUpload(
      jobCaptureBucket(supabase),
      id,
      input.data,
      mime,
    )
    return ticket
      ? json(ticket)
      : json(
          { error: 'A different file is already saved at this location' },
          409,
        )
  })
}

export async function PATCH(request: NextRequest, params: Params) {
  return withCapture(params, async (supabase, id, access) => {
    const input = z
      .object({ confirmed: z.boolean() })
      .safeParse(await request.json().catch(() => null))
    if (!input.success)
      return json({ error: 'Choose whether permission is confirmed' }, 400)

    const permissionAt = input.data.confirmed ? new Date().toISOString() : null
    const { error } = await supabase
      .from('ops_job_capture_permissions')
      .upsert({
        appointment_id: id,
        confirmed_at: permissionAt,
        confirmed_by: input.data.confirmed ? access.id : null,
      })
    if (error) throw error
    return json({ permissionAt })
  })
}

export async function DELETE(request: NextRequest, params: Params) {
  return withCapture(params, async (supabase, id) => {
    const file = request.nextUrl.searchParams.get('file')
    if (!file || !isJobCaptureObjectName(file))
      return json({ error: 'File not found' }, 404)
    const { error } = await jobCaptureBucket(supabase).remove([`${id}/${file}`])
    if (error) throw error
    return json({ removed: true })
  })
}
