import { requireAnyRole } from '@/lib/auth'
import { listStudioProjects } from '@/lib/daily-edit/studio'
import { studioProjectId } from '@/lib/daily-edit/studio-shared'
import { createAdminClient } from '@/supabase/server'
import { PublishingQueue } from '@/components/admin/ops/publishing-queue'

export default async function PublishingPage({
  searchParams,
}: {
  searchParams: Promise<{
    test?: string
    draft?: string
    connection?: string
    project?: string
  }>
}) {
  const actor = await requireAnyRole(['owner', 'admin', 'marketing'])
  const params = await searchParams
  const test = params.test === '1'
  const approvedProjects = test
    ? []
    : (await listStudioProjects(createAdminClient())).flatMap(
        ({ id, project_title: title, status, revision }) =>
          id && title && status === 'approved' ? [{ id, title, revision }] : [],
      )
  const project = studioProjectId.safeParse(params.project)
  const initialProject =
    project.success && approvedProjects.some(({ id }) => id === project.data)
      ? project.data
      : undefined
  return (
    <PublishingQueue
      key={`${params.test ?? 'business'}:${params.draft ?? ''}:${initialProject ?? ''}`}
      owner={actor.role === 'owner'}
      test={test}
      approvedProjects={approvedProjects}
      initialProject={initialProject}
      initialDraft={params.draft}
      connection={
        params.connection === 'authorized' || params.connection === 'failed'
          ? params.connection
          : undefined
      }
    />
  )
}
