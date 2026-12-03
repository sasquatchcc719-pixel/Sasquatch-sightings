import { requireAnyRole } from '@/lib/auth'
import { PublishingQueue } from '@/components/admin/ops/publishing-queue'

export default async function PublishingPage({
  searchParams,
}: {
  searchParams: Promise<{ test?: string; draft?: string; connection?: string }>
}) {
  const actor = await requireAnyRole(['owner', 'admin', 'marketing'])
  const params = await searchParams
  return (
    <PublishingQueue
      key={`${params.test ?? 'business'}:${params.draft ?? ''}`}
      owner={actor.role === 'owner'}
      test={params.test === '1'}
      initialDraft={params.draft}
      connection={
        params.connection === 'authorized' || params.connection === 'failed'
          ? params.connection
          : undefined
      }
    />
  )
}
