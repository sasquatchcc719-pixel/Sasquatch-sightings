import Link from 'next/link'
import { ArrowLeft, Download, Film, ImageIcon } from 'lucide-react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DailyEditPanel } from '@/components/admin/ops/daily-edit-panel'
import { Badge } from '@/components/ui/badge'
import { requireAnyRole } from '@/lib/auth'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import { jobCaptureEndpoint, type JobCaptureMedia } from '@/lib/ops/job-capture'
import {
  JOB_CAPTURE_OFFICE_ROLES,
  loadJobCaptureMedia,
} from '@/lib/ops/job-capture.server'
import { createAdminClient } from '@/supabase/server'

function firstRelation<T>(relation: T | T[] | null): T | null {
  return Array.isArray(relation) ? (relation[0] ?? null) : relation
}

type CaptureJob = {
  id: string
  start_time: string | null
  media: JobCaptureMedia[]
  mediaUnavailable: boolean
  note: string | undefined
  permissionAt: string | undefined
  invoice: { id: string; invoice_number: number | null }
}

async function loadDay(date: string) {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('ops_appointments')
    .select(
      'id, start_time, ops_invoices!inner(id, invoice_number), ops_job_field_notes(note), ops_job_capture_permissions(confirmed_at)',
    )
    .eq('appointment_date', date)
    .eq('kind', 'service')
    .order('start_time')
    .order('id')

  if (error) throw error
  const jobs = await Promise.all(
    data.map(async (job): Promise<CaptureJob | null> => {
      const invoice = firstRelation(job.ops_invoices)
      if (!invoice) return null

      let media: JobCaptureMedia[] = []
      let mediaUnavailable = false
      try {
        media = await loadJobCaptureMedia(supabase, job.id)
      } catch {
        mediaUnavailable = true
      }
      const note = firstRelation(job.ops_job_field_notes)?.note
      if (!mediaUnavailable && !note?.trim() && media.length === 0) return null
      return {
        id: job.id,
        start_time: job.start_time,
        media,
        mediaUnavailable,
        note,
        permissionAt: firstRelation(job.ops_job_capture_permissions)
          ?.confirmed_at,
        invoice,
      }
    }),
  )
  return jobs.filter((job): job is CaptureJob => Boolean(job))
}

export default async function DailyCapturePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>
}) {
  const access = await requireAnyRole([...JOB_CAPTURE_OFFICE_ROLES])
  const parsed = z.iso.date().safeParse((await searchParams).date)
  const date = parsed.success ? parsed.data : mountainDateKey(new Date())
  const jobs = await loadDay(date)

  return (
    <main className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/admin/operations/invoices"
            className="text-muted-foreground mb-2 inline-flex items-center gap-1.5 text-sm hover:underline"
          >
            <ArrowLeft className="size-4" aria-hidden="true" /> Invoices
          </Link>
          <h1 className="text-2xl font-bold">Daily capture</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Photos, video, and field notes from invoices on the selected service
            date.
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            Service date
            <input
              type="date"
              name="date"
              defaultValue={date}
              required
              className="bg-background border-input h-9 rounded-md border px-2"
            />
          </label>
          <Button type="submit" variant="outline">
            View day
          </Button>
        </form>
      </div>

      {access.role !== 'dispatcher' && (
        <DailyEditPanel
          key={date}
          date={date}
          eligible={jobs.reduce(
            (sum, job) => sum + (job.permissionAt ? job.media.length : 0),
            0,
          )}
          canApprove={access.role === 'admin' || access.role === 'owner'}
        />
      )}

      {jobs.length === 0 && (
        <Card className="text-muted-foreground p-5 text-sm">
          No saved captures or field notes for this service date.
        </Card>
      )}
      {jobs.map((job) => (
        <Card key={job.id} className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <Link
                href={`/admin/operations/invoices/${job.invoice.id}`}
                className="font-semibold underline-offset-4 hover:underline"
              >
                {job.invoice.invoice_number != null
                  ? `Invoice #${job.invoice.invoice_number}`
                  : 'Open invoice'}
              </Link>
              {job.start_time && (
                <p className="text-muted-foreground text-xs">
                  {job.start_time.slice(0, 5)} · Mountain Time
                </p>
              )}
            </div>
            {job.media.length > 0 && (
              <Badge variant="outline">
                {job.permissionAt
                  ? 'Permission confirmed'
                  : 'Held for customer permission'}
              </Badge>
            )}
          </div>
          {job.mediaUnavailable && (
            <p className="text-destructive text-sm" role="alert">
              This job’s files could not load. Reload to try again.
            </p>
          )}
          {job.media.length > 0 && (
            <ul className="border-border/60 divide-border/60 divide-y rounded-lg border">
              {job.media.map((file) => {
                const Icon = file.kind === 'video' ? Film : ImageIcon
                return (
                  <li
                    key={file.name}
                    className="flex items-center gap-2 px-3 py-2 text-sm"
                  >
                    <Icon
                      className="text-muted-foreground size-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={file.label}
                    >
                      {file.label}
                    </span>
                    {job.permissionAt && (
                      <Button asChild variant="ghost" size="sm">
                        <a
                          href={`${jobCaptureEndpoint(job.id)}?download=${encodeURIComponent(file.name)}`}
                          aria-label={`Download ${file.label}`}
                        >
                          <Download aria-hidden="true" /> Download
                        </a>
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {job.note?.trim() && (
            <div className="space-y-1 text-sm">
              <h2 className="font-medium">Field note</h2>
              <p className="whitespace-pre-wrap">{job.note}</p>
            </div>
          )}
        </Card>
      ))}
    </main>
  )
}
