import { createAdminClient } from '@/supabase/server'
import { processPublishingQueue } from '@/lib/publishing/queue'

export const maxDuration = 300

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' }
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers })
  }
  try {
    return Response.json(
      await processPublishingQueue(
        createAdminClient(),
        process.env.VERCEL_ENV === 'production',
      ),
      { headers },
    )
  } catch (error) {
    console.error(
      '[cron/publishing] queue failed',
      error instanceof Error ? error.name : 'UnknownError',
    )
    return Response.json(
      { error: 'Could not check publishing jobs.' },
      { status: 500, headers },
    )
  }
}
