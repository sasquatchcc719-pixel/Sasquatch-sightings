import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'
import {
  createStudioProject,
  prepareStudioUpload,
} from '@/lib/daily-edit/studio'
import { getStudioEdit } from '@/lib/daily-edit/store'
import {
  studioInput,
  studioProjectId,
  studioTitle,
} from '@/lib/daily-edit/studio-shared'
import { createAdminClient } from '@/supabase/server'

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), title: studioTitle }),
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
    const project = await getStudioEdit(db, input.project)
    if (!project) return json({ error: 'Project not found.' }, 404)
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
