import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, Camera, Clapperboard, Send } from 'lucide-react'
import {
  StudioProjectCreate,
  StudioUploads,
} from '@/components/admin/marketing/StudioProjectControls'
import { DailyEditPanel } from '@/components/admin/ops/daily-edit-panel'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { requireAnyRole } from '@/lib/auth'
import { DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'
import { dailyEditInputs, getStudioEdit } from '@/lib/daily-edit/store'
import { listStudioProjects, studioFiles } from '@/lib/daily-edit/studio'
import {
  contentStudioPage,
  editSelection,
  studioUrl,
} from '@/lib/daily-edit/studio-shared'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import { publishingPage } from '@/lib/publishing/shared'
import { createAdminClient } from '@/supabase/server'

const statusLabels = {
  queued: 'Queued',
  processing: 'Editing',
  review: 'Ready to review',
  approved: 'Approved',
  held: 'Draft project',
  skipped: 'No draft',
  failed: 'Needs attention',
}

export default async function ContentStudioPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; project?: string }>
}) {
  const actor = await requireAnyRole([...DAILY_EDIT_ROLES])
  const params = await searchParams
  const selection = editSelection.safeParse(params)
  if (
    !selection.success &&
    (params.date !== undefined || params.project !== undefined)
  )
    notFound()
  const canApprove = actor.role === 'owner' || actor.role === 'admin'
  const db = createAdminClient()

  if (selection.success) {
    const { date, project } = selection.data
    const custom = project ? await getStudioEdit(db, project) : null
    if (project && !custom) notFound()
    const files = project ? await studioFiles(db, project) : []
    const captures = date ? await dailyEditInputs(db, date) : []
    const eligible = project
      ? files.length
      : captures.reduce((count, { sources }) => count + sources.length, 0)
    const formattedDate = date
      ? new Intl.DateTimeFormat('en-US', {
          dateStyle: 'long',
          timeZone: 'UTC',
        }).format(new Date(date))
      : ''

    return (
      <main className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
        <header>
          <Link
            href={contentStudioPage}
            className="text-muted-foreground mb-2 inline-flex items-center gap-1.5 text-sm hover:underline"
          >
            <ArrowLeft className="size-4" aria-hidden="true" /> Content Studio
          </Link>
          <h1 className="text-2xl font-bold">
            {custom?.project_title ?? `Job footage for ${formattedDate}`}
          </h1>
          {date && (
            <p className="text-muted-foreground mt-1 text-sm">
              Edit footage, photos and field notes from invoices for this
              service day.
            </p>
          )}
        </header>
        {project && <StudioUploads project={project} files={files} />}
        <DailyEditPanel
          key={project ?? date}
          selection={selection.data}
          eligible={eligible}
          canApprove={canApprove}
        />
      </main>
    )
  }

  const projects = (await listStudioProjects(db)).slice(0, 12)
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/admin/marketing"
            className="text-muted-foreground mb-2 inline-flex items-center gap-1.5 text-sm hover:underline"
          >
            <ArrowLeft className="size-4" aria-hidden="true" /> Marketing
          </Link>
          <h1 className="text-3xl font-bold tracking-tight">Content Studio</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Make a private draft from a day’s job footage or start a video of
            your own.
          </p>
        </div>
        <Button asChild variant="outline" className="mt-2">
          <Link href={publishingPage}>
            <Send aria-hidden="true" /> Publishing Queue
          </Link>
        </Button>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="gap-4 p-5">
          <div>
            <span className="mb-3 inline-flex rounded-lg bg-emerald-600/15 p-2 text-emerald-700 dark:text-emerald-300">
              <Camera className="size-5" aria-hidden="true" />
            </span>
            <h2 className="text-lg font-semibold">Use job footage</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Pull in David’s cleared clips, photos and field notes from the
              day’s invoices.
            </p>
          </div>
          <form
            action={contentStudioPage}
            method="get"
            className="mt-auto space-y-2"
          >
            <label
              htmlFor="studio-service-date"
              className="text-sm font-medium"
            >
              Service date
            </label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="studio-service-date"
                type="date"
                name="date"
                defaultValue={mountainDateKey(new Date())}
                required
                className="min-w-40 flex-1"
              />
              <Button type="submit" variant="secondary">
                Open day <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          </form>
        </Card>
        <Card className="gap-4 border-emerald-600/35 p-5">
          <div>
            <span className="mb-3 inline-flex rounded-lg bg-emerald-600/15 p-2 text-emerald-700 dark:text-emerald-300">
              <Clapperboard className="size-5" aria-hidden="true" />
            </span>
            <h2 className="text-lg font-semibold">New video</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Start a named project with clips and photos of your own.
            </p>
          </div>
          <StudioProjectCreate />
        </Card>
      </div>
      <section aria-labelledby="studio-projects" className="space-y-3">
        <h2 id="studio-projects" className="text-lg font-semibold">
          Your video projects
        </h2>
        {projects.length ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {projects.map(
              ({ id, project_title: title, status }) =>
                id && (
                  <li key={id}>
                    <Link
                      href={studioUrl({ project: id })}
                      className="bg-card hover:bg-muted/65 flex items-center gap-3 rounded-lg border p-3"
                    >
                      <Clapperboard
                        className="text-muted-foreground size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {title}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {statusLabels[status]}
                        </span>
                      </span>
                      <ArrowRight
                        className="text-muted-foreground size-4 shrink-0"
                        aria-hidden="true"
                      />
                    </Link>
                  </li>
                ),
            )}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">
            Video projects you create will appear here.
          </p>
        )}
      </section>
    </main>
  )
}
