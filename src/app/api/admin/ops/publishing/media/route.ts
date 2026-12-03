import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { createAdminClient } from '@/supabase/server'
import { publishingMedia, PublishingError } from '@/lib/publishing/queue'
import { draftRef } from '@/lib/publishing/shared'

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
}

export async function GET(request: Request) {
  try {
    await requireAnyRole(['owner', 'admin', 'marketing'])
    const query = new URL(request.url).searchParams
    const input = draftRef.safeParse({
      id: query.get('id'),
      revision: query.get('revision'),
    })
    if (!input.success)
      return Response.json(
        { error: z.prettifyError(input.error) },
        { status: 400, headers },
      )
    const url = await publishingMedia(
      createAdminClient(),
      input.data.id,
      input.data.revision,
      query.has('download'),
    )
    return new Response(null, {
      status: 307,
      headers: { ...headers, Location: url },
    })
  } catch (error) {
    const status =
      error instanceof PublishingError
        ? error.status
        : error instanceof Error && error.message === 'Not authorized'
          ? 403
          : 500
    return Response.json(
      {
        error:
          status === 500
            ? 'Could not read the private media.'
            : error instanceof Error
              ? error.message
              : 'Media unavailable.',
      },
      { status, headers },
    )
  }
}
