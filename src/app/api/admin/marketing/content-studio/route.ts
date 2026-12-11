import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { DAILY_EDIT_BUCKET, DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'
import {
  createStudioProject,
  prepareStudioUpload,
} from '@/lib/daily-edit/studio'
import { jobCaptureBucket } from '@/lib/ops/job-capture.server'
import {
  attachStudioJobFootage,
  studioProjectInputs,
} from '@/lib/daily-edit/studio-inputs'
import { getStudioEdit, updateDailyEdit } from '@/lib/daily-edit/store'
import {
  studioInput,
  studioInputsBucket,
  studioProjectId,
  studioTitle,
} from '@/lib/daily-edit/studio-shared'
import { findFinishedVideo } from '@/lib/publishing/finished-video'
import { createAdminClient } from '@/supabase/server'

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), title: studioTitle }),
  z.object({
    action: z.literal('attach-job-footage'),
    project: studioProjectId,
    date: z.iso.date(),
  }),
  z.object({ action: z.literal('trash'), project: studioProjectId }),
  z.object({ action: z.literal('restore'), project: studioProjectId }),
  z.object({
    action: z.literal('upload'),
    project: studioProjectId,
    file: studioInput,
  }),
])

function json(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

function privateRedirect(url: string) {
  return NextResponse.redirect(url, {
    headers: {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

export async function GET(request: Request) {
  try {
    await requireAnyRole([...DAILY_EDIT_ROLES])
    const query = new URL(request.url).searchParams
    const db = createAdminClient()
    const finished = query.get('finished')
    if (finished !== null) {
      const video = await findFinishedVideo(db, finished)
      if (!video)
        return json({ error: 'This finished video is unavailable.' }, 404)
      const { data, error } = await db.storage
        .from(DAILY_EDIT_BUCKET)
        .createSignedUrl(
          video.artifact,
          900,
          query.has('download')
            ? { download: `${video.title}.mp4` }
            : undefined,
        )
      if (error) throw error
      return privateRedirect(data.signedUrl)
    }
    const project = studioProjectId.safeParse(query.get('project'))
    const file = query.get('file')
    if (!project.success || !file)
      return json({ error: 'Choose a project file.' }, 400)
    const saved = await getStudioEdit(db, project.data)
    const source =
      saved &&
      (await studioProjectInputs(db, saved))
        .flatMap(({ media }) => media)
        .find((entry) => entry.file === file)?.source
    if (!source) return json({ error: 'This source file is unavailable.' }, 404)
    const bucket = source.projectId
      ? db.storage.from(studioInputsBucket)
      : jobCaptureBucket(db)
    const { data, error } = await bucket.createSignedUrl(
      `${source.projectId ?? source.appointmentId}/${source.file}`,
      300,
    )
    if (error) throw error
    return privateRedirect(data.signedUrl)
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized')
      return json({ error: 'Content access required.' }, 403)
    console.error(
      '[content-studio] preview failed',
      error instanceof Error ? error.name : 'UnknownError',
    )
    return json({ error: 'Could not open the source file.' }, 500)
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireAnyRole([...DAILY_EDIT_ROLES])
    const parsed = command.safeParse(await request.json().catch(() => null))
    if (!parsed.success)
      return json(
        { error: 'Check the project name or file size and try again.' },
        400,
      )
    const input = parsed.data
    const db = createAdminClient()
    if (input.action === 'create') {
      return json(await createStudioProject(db, input.title, actor.id), 201)
    }
    if (input.action === 'trash' || input.action === 'restore') {
      if (actor.role !== 'owner' && actor.role !== 'admin')
        return json({ error: 'Owner or admin access is required.' }, 403)
      const project = await getStudioEdit(db, input.project, {
        includeTrash: true,
      })
      if (!project) return json({ error: 'Project not found.' }, 404)
      if (project.status === 'processing' || project.status === 'queued')
        return json(
          {
            error: 'Wait for the render to finish before moving this project.',
          },
          409,
        )
      const trash = input.action === 'trash'
      if (trash === Boolean(project.studio_deleted_at))
        return json({ saved: true })
      const updated = await updateDailyEdit(db, project, {
        studio_deleted_at: trash ? new Date().toISOString() : null,
      })
      return updated
        ? json({ saved: true })
        : json({ error: 'The project changed. Refresh and try again.' }, 409)
    }
    const project = await getStudioEdit(db, input.project)
    if (!project) return json({ error: 'Project not found.' }, 404)
    if (input.action === 'attach-job-footage') {
      const result = await attachStudioJobFootage(db, project, input.date)
      return result.saved ? json(result) : json({ error: result.error }, 409)
    }
    const upload = await prepareStudioUpload(db, project, input.file)
    if (!upload)
      return json(
        {
          error: 'Use a supported file format and up to eight clips or photos.',
        },
        409,
      )
    return json(upload)
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized')
      return json({ error: 'Content access required.' }, 403)
    console.error(
      '[content-studio] request failed',
      error instanceof Error ? error.name : 'UnknownError',
    )
    return json({ error: 'Could not save this change. Try again.' }, 500)
  }
}
