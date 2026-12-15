import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import {
  isJobCaptureObjectName,
  JOB_CAPTURE_PHOTO_MAX_BYTES,
  jobCaptureMime,
} from '@/lib/ops/job-capture'
import {
  captureUploadRequest,
  loadPreExistingDamage,
  preExistingDamageBucket,
  prepareCaptureUpload,
} from '@/lib/ops/job-capture.server'
import { assertTechAppointmentAccess } from '@/lib/ops/tech-job-access'
import { createAdminClient } from '@/supabase/server'

type Params = { params: Promise<{ id: string }> }
type AdminClient = ReturnType<typeof createAdminClient>
const headers = { 'Cache-Control': 'private, no-store' }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers })
}

async function withDamagePhotos(
  { params }: Params,
  run: (supabase: AdminClient, id: string) => Promise<Response>,
) {
  try {
    const access = await requireAnyRole([
      'admin',
      'owner',
      'dispatcher',
      'tech',
    ])
    const parsed = z.uuid().safeParse((await params).id)
    if (!parsed.success) return json({ error: 'Job not found' }, 404)

    const id = parsed.data.toLowerCase()
    const supabase = createAdminClient()
    if (access.role === 'tech') {
      await assertTechAppointmentAccess(supabase, access, id)
    } else {
      const { data, error } = await supabase
        .from('ops_appointments')
        .select('id')
        .eq('id', id)
        .maybeSingle()
      if (error) throw error
      if (!data) return json({ error: 'Job not found' }, 404)
    }
    return await run(supabase, id)
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized')
      return json({ error: 'Job documentation access required' }, 403)
    console.error(
      '[pre-existing-damage]',
      error instanceof Error ? error.name : 'Request failed',
    )
    return json(
      { error: 'Could not access damage photos. Please try again.' },
      500,
    )
  }
}

function photoMime(name: string | null) {
  if (!name || !isJobCaptureObjectName(name)) return null
  const mime = jobCaptureMime(name, '')
  return mime?.startsWith('image/') ? mime : null
}

export async function GET(request: NextRequest, params: Params) {
  return withDamagePhotos(params, async (supabase, id) => {
    if (request.nextUrl.searchParams.has('download'))
      return json({ error: 'Photo not found' }, 404)
    const name = request.nextUrl.searchParams.get('view')
    if (name === null)
      return json({ media: await loadPreExistingDamage(supabase, id) })
    const mime = photoMime(name)
    if (!mime) return json({ error: 'Photo not found' }, 404)

    const { data, error } = await preExistingDamageBucket(supabase)
      .download(`${id}/${name}`)
      .asStream()
    if (error) {
      if (error.status === 404 || error.statusCode === '404')
        return json({ error: 'Photo not found' }, 404)
      throw error
    }
    return new Response(data, {
      headers: {
        ...headers,
        'Content-Type': mime,
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })
}

export async function POST(request: NextRequest, params: Params) {
  return withDamagePhotos(params, async (supabase, id) => {
    const input = captureUploadRequest.safeParse(
      await request.json().catch(() => null),
    )
    if (!input.success || input.data.bytes > JOB_CAPTURE_PHOTO_MAX_BYTES)
      return json({ error: 'Choose a photo up to 50 MB' }, 400)
    const mime = jobCaptureMime(input.data.fileName, input.data.mimeType)
    if (!mime?.startsWith('image/'))
      return json(
        { error: 'Choose a JPEG, PNG, WebP, HEIC or HEIF photo' },
        400,
      )

    const ticket = await prepareCaptureUpload(
      preExistingDamageBucket(supabase),
      id,
      { ...input.data, uploadId: input.data.uploadId.toLowerCase() },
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

export async function DELETE(request: NextRequest, params: Params) {
  return withDamagePhotos(params, async (supabase, id) => {
    const name = request.nextUrl.searchParams.get('file')
    if (!photoMime(name)) return json({ error: 'Photo not found' }, 404)
    const { error } = await preExistingDamageBucket(supabase).remove([
      `${id}/${name}`,
    ])
    if (error) throw error
    return json({ removed: true })
  })
}
