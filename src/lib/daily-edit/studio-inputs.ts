import {
  dailyEditInputs,
  updateDailyEdit,
  type EditDb,
  type EditRow,
  type EditSource,
} from './store'
import { studioFiles } from './studio'
import type { StudioFile } from './studio-shared'

type ProjectAsset = StudioFile & { source: EditSource }

export async function studioProjectInputs(db: EditDb, row: EditRow) {
  const projectId = row.id!
  const [uploads, ...jobDays] = await Promise.all([
    studioFiles(db, projectId),
    ...(row.studio_service_dates ?? []).map(async (date) => ({
      date,
      jobs: await dailyEditInputs(db, date),
    })),
  ])
  const jobs = jobDays.flatMap(({ date, jobs }) =>
    jobs.map(({ sources, note }) => ({
      note,
      media: sources.map(
        (capture): ProjectAsset => ({
          file: `job:${capture.appointmentId}:${capture.file}`,
          name: capture.file.slice(37),
          kind: capture.kind,
          serviceDate: date,
          source: { ...capture, serviceDate: date },
        }),
      ),
    })),
  )
  return [
    {
      note: row.project_title ?? '',
      media: uploads.map(
        (file): ProjectAsset => ({
          ...file,
          source: { projectId, file: file.file, kind: file.kind },
        }),
      ),
    },
    ...jobs,
  ]
}

export async function attachStudioJobFootage(
  db: EditDb,
  row: EditRow,
  date: string,
) {
  const existing = row.studio_service_dates ?? []
  if (existing.includes(date)) return { saved: true }
  if (row.status === 'queued' || row.status === 'processing')
    return { error: 'Wait for the current render before adding job footage.' }
  if (!(await dailyEditInputs(db, date)).some(({ sources }) => sources.length))
    return {
      error:
        'There are no photos or clips cleared for marketing on this service date.',
    }
  return (await updateDailyEdit(db, row, {
    studio_service_dates: [...existing, date],
  }))
    ? { saved: true }
    : { error: 'This project changed. Refresh and try again.' }
}
