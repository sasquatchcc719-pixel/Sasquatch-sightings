import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'
import { DAVID_CANVASS_USER_ID } from '@/lib/gps/canvassAutoStop'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { canReview } = await getTechSuggestionAccess()
  if (!canReview) return new Response(null, { status: 403, headers })

  const id = z.uuid().safeParse((await params).id)
  if (!id.success) return new Response(null, { status: 404, headers })
  const { data, error } = await createAdminClient()
    .from('tech_suggestions')
    .select('codex_patch')
    .eq('id', id.data)
    .eq('submitter_user_id', DAVID_CANVASS_USER_ID)
    .eq('codex_state', 'ready')
    .maybeSingle()
  if (error) return new Response(null, { status: 500, headers })
  if (!data?.codex_patch) return new Response(null, { status: 404, headers })

  return new Response(data.codex_patch, {
    headers: {
      ...headers,
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="sightings-${id.data}.patch"`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
