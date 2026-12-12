import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Download,
  Film,
  Send,
  Trash2,
} from 'lucide-react'
import { FinishedVideoRename } from '@/components/admin/marketing/FinishedVideoRename'
import {
  StudioProjectCreate,
  StudioTrashAction,
} from '@/components/admin/marketing/StudioProjectControls'
import { DailyEditPanel } from '@/components/admin/ops/daily-edit-panel'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { requireAnyRole } from '@/lib/auth'
import { DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'
import { dailyEditInputs, getStudioEdit } from '@/lib/daily-edit/store'
import { listStudioEdits } from '@/lib/daily-edit/studio-catalog'
import { studioProjectInputs } from '@/lib/daily-edit/studio-inputs'
import {
  findFinishedVideo,
  listFinishedVideoPage,
} from '@/lib/publishing/finished-video'
import {
  contentStudioPage,
  editSelection,
  studioFinishedUrl,
  studioMediaEndpoint,
  studioUrl,
} from '@/lib/daily-edit/studio-shared'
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
  searchParams: Promise<{
    date?: string
    project?: string
    finished?: string
    projectsPage?: string
    videosPage?: string
    trash?: string
  }>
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

  if (params.finished !== undefined) {
    if (params.date !== undefined || params.project !== undefined) notFound()
    const video = await findFinishedVideo(db, params.finished)
    if (!video) notFound()
    const source = `${studioMediaEndpoint}?${new URLSearchParams({ finished: video.key })}`
    return (
      <main className="mx-auto max-w-5xl space-y-4 p-4 md:p-6">
        <Link
          href={`${contentStudioPage}#studio-finished`}
          className="text-muted-foreground inline-flex items-center gap-1.5 text-sm hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Content Studio
        </Link>
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{video.title}</h1>
            <p className="text-muted-foreground text-sm">
              Finished MP4 · {formatDate(video.date)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={`${source}&download=1`}>
                <Download aria-hidden="true" /> Download MP4
              </a>
            </Button>
            {actor.role === 'owner' && <FinishedVideoRename video={video} />}
          </div>
        </header>
        <video
          controls
          playsInline
          preload="metadata"
          src={source}
          aria-label={video.title}
          className="max-h-[70vh] min-h-48 w-full rounded-xl bg-black"
        />
      </main>
    )
  }

  if (selection.success) {
    const { date, project } = selection.data
    const custom = project ? await getStudioEdit(db, project) : null
    if (project && !custom) notFound()
    const files = custom
      ? (await studioProjectInputs(db, custom)).flatMap(({ media }) =>
          media.map(({ file, name, kind, serviceDate }) => ({
            file,
            name,
            kind,
            serviceDate,
          })),
        )
      : []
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
      <main className="mx-auto w-full max-w-[90rem] space-y-4 p-3 md:p-5">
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
        <DailyEditPanel
          key={project ?? date}
          selection={selection.data}
          eligible={eligible}
          studioFiles={project ? files : undefined}
          studioServiceDates={custom?.studio_service_dates}
          canApprove={canApprove}
        />
      </main>
    )
  }

  const trash = params.trash === '1'
  if (trash && !canApprove) notFound()
  const projectsPage = pageNumber(params.projectsPage)
  const videosPage = pageNumber(params.videosPage)
  const [projectsResult, videosResult] = await Promise.allSettled([
    listStudioEdits(db, (projectsPage - 1) * pageSize, pageSize, trash),
    trash
      ? null
      : listFinishedVideoPage(db, (videosPage - 1) * pageSize, pageSize),
  ])
  const projects =
    projectsResult.status === 'fulfilled' ? projectsResult.value : null
  const exports =
    videosResult.status === 'fulfilled' ? videosResult.value : null
  const projectPageUrl = (page: number) =>
    libraryUrl({ projectsPage: page, videosPage, trash }, 'studio-projects')
  const finishedPageUrl = (page: number) =>
    libraryUrl({ projectsPage, videosPage: page, trash }, 'studio-finished')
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
            Make and revisit video projects, or find your finished exports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {trash ? (
            <Button asChild variant="outline">
              <Link href={contentStudioPage}>Back to projects</Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="outline">
                <Link href="#studio-finished">Finished videos</Link>
              </Button>
              {canApprove && (
                <Button asChild variant="outline">
                  <Link href={`${contentStudioPage}?trash=1`}>
                    <Trash2 aria-hidden="true" /> Trash
                  </Link>
                </Button>
              )}
              <Button asChild variant="outline">
                <Link href={publishingPage}>
                  <Send aria-hidden="true" /> Publishing Queue
                </Link>
              </Button>
            </>
          )}
        </div>
      </header>

      {!trash && (
        <Card className="max-w-xl gap-4 border-emerald-600/35 p-5">
          <div>
            <span className="mb-3 inline-flex rounded-lg bg-emerald-600/15 p-2 text-emerald-700 dark:text-emerald-300">
              <Clapperboard className="size-5" aria-hidden="true" />
            </span>
            <h2 className="text-lg font-semibold">New video</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Open the editor, then add uploads or cleared job footage from its
              media library.
            </p>
          </div>
          <StudioProjectCreate />
        </Card>
      )}
      <section aria-labelledby="studio-projects" className="space-y-3">
        <h2 id="studio-projects" className="scroll-mt-8 text-lg font-semibold">
          {trash ? 'Project trash' : 'Your video projects'}
        </h2>
        {projects ? (
          projects.rows.length ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {projects.rows.map(
                ({ id, project_title, service_date, status }) => {
                  const title =
                    project_title ??
                    `Job footage · ${formatDate(service_date!)}`
                  const href = service_date
                    ? studioUrl({ date: service_date })
                    : studioUrl({ project: id! })
                  return (
                    <li
                      key={id ?? service_date}
                      className="bg-card flex min-w-0 items-center gap-1 rounded-lg border pr-2"
                    >
                      <LibraryCard
                        href={trash ? undefined : href}
                        title={title}
                        subtitle={trash ? 'In Trash' : statusLabels[status]}
                      />
                      {id &&
                        !service_date &&
                        canApprove &&
                        status !== 'queued' &&
                        status !== 'processing' && (
                          <StudioTrashAction
                            project={id}
                            title={title}
                            restore={trash}
                          />
                        )}
                    </li>
                  )
                },
              )}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              {trash ? 'Trash is empty.' : 'Saved projects will appear here.'}
            </p>
          )
        ) : (
          <p className="text-muted-foreground text-sm">
            Projects could not be loaded.
          </p>
        )}
        {projects && (
          <LibraryPager
            label="Projects"
            page={projectsPage}
            hasMore={projects.hasMore}
            href={projectPageUrl}
          />
        )}
      </section>
      {!trash && (
        <section aria-labelledby="studio-finished" className="space-y-3">
          <div>
            <h2
              id="studio-finished"
              className="scroll-mt-8 text-lg font-semibold"
            >
              Finished videos
            </h2>
            <p className="text-muted-foreground text-sm">
              Saved MP4s you can watch or download. Use a project above to edit
              its timeline.
            </p>
          </div>
          {exports ? (
            exports.videos.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {exports.videos.map(({ key, date, title }) => (
                  <li key={key} className="bg-card min-w-0 rounded-lg border">
                    <LibraryCard
                      href={studioFinishedUrl(key)}
                      title={title}
                      subtitle={`Finished MP4 · ${formatDate(date)}`}
                      finished
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                No finished videos have been saved yet.
              </p>
            )
          ) : (
            <p className="text-muted-foreground text-sm">
              Finished videos could not be loaded.
            </p>
          )}
          {exports && (
            <LibraryPager
              label="Finished videos"
              page={videosPage}
              hasMore={exports.hasMore}
              href={finishedPageUrl}
            />
          )}
        </section>
      )}
    </main>
  )
}

const pageSize = 12
const dateLabel = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

function formatDate(date: string) {
  return dateLabel.format(new Date(date))
}

function pageNumber(value?: string) {
  const page = Number(value)
  return Number.isSafeInteger(page) && page > 0 && page <= 10000 ? page : 1
}

function libraryUrl(
  options: { projectsPage: number; videosPage: number; trash: boolean },
  section: string,
) {
  const query = new URLSearchParams()
  if (options.trash) query.set('trash', '1')
  if (options.projectsPage > 1)
    query.set('projectsPage', String(options.projectsPage))
  if (options.videosPage > 1)
    query.set('videosPage', String(options.videosPage))
  return `${contentStudioPage}${query.size ? `?${query}` : ''}#${section}`
}

function LibraryCard({
  href,
  title,
  subtitle,
  finished,
}: {
  href?: string
  title: string
  subtitle: string
  finished?: boolean
}) {
  const Icon = finished ? Film : Clapperboard
  const contents = (
    <>
      <Icon
        className="text-muted-foreground size-4 shrink-0"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-muted-foreground text-xs">{subtitle}</span>
      </span>
      {href && (
        <ArrowRight
          className="text-muted-foreground size-4 shrink-0"
          aria-hidden="true"
        />
      )}
    </>
  )
  const base = 'flex min-w-0 flex-1 items-center gap-3 rounded-lg p-3'
  return href ? (
    <Link href={href} className={`${base} hover:bg-muted/65`}>
      {contents}
    </Link>
  ) : (
    <div className={base}>{contents}</div>
  )
}

function LibraryPager({
  label,
  page,
  hasMore,
  href,
}: {
  label: string
  page: number
  hasMore: boolean
  href: (page: number) => string
}) {
  if (page === 1 && !hasMore) return null
  return (
    <nav aria-label={`${label} pages`} className="flex items-center gap-2">
      {page > 1 && (
        <Button asChild size="sm" variant="outline">
          <Link href={href(page - 1)}>Previous</Link>
        </Button>
      )}
      <span className="text-muted-foreground text-xs">Page {page}</span>
      {hasMore && (
        <Button asChild size="sm" variant="outline">
          <Link href={href(page + 1)}>Next</Link>
        </Button>
      )}
    </nav>
  )
}
