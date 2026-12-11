import { randomUUID } from 'node:crypto'
import { studioProjectInputs } from './studio-inputs'
import { framingBounds } from './framing'
import { MAX_EDIT_DURATION, type EditPlan, type EditSource } from './shared'
import {
  studioMaximumFiles,
  studioPhotoSeconds,
  type StudioTimeline,
} from './studio-shared'
import {
  DAILY_EDITS_TABLE,
  dailyEditInputs,
  dailyEditView,
  getDailyEdit,
  isWorking,
  updateDailyEdit,
  type EditDb,
  type EditRow,
} from './store'

export async function queueDailyEdit(
  db: EditDb,
  date: string | null,
  requestedBy: string,
  row: EditRow | null,
  note: string | null = null,
  manual?: StudioTimeline,
) {
  const patch: Partial<EditRow> & { revision: string } = {
    revision: randomUUID(),
    requested_by: requestedBy,
    requested_at: new Date().toISOString(),
    status: 'queued',
    claim_expires_at: null,
    artifact: null,
    revision_note: note,
    layout_override: null,
    remove_music: false,
    music_slot: null,
    plan: null,
    sources: [],
    message: null,
    approved_at: null,
    approved_by: null,
  }

  if (date === null) {
    if (!row?.id || row.service_date !== null)
      return { error: 'Open a saved project first.' }
    const inputs = await studioProjectInputs(db, row)
    const files = inputs.flatMap(({ media }) => media)
    if (!files.length)
      return { error: 'Add a video or photo before generating a draft.' }
    if (inputs[0].media.length > studioMaximumFiles)
      return { error: 'Use up to eight uploaded clips or photos in a project.' }
    if (manual) {
      const sources: EditSource[] = []
      const assets = new Map<string, number>()
      const shots: EditPlan['shots'] = []
      for (const { file, start, end } of manual) {
        const source = files.find((entry) => entry.file === file)
        if (!source || (source.kind === 'photo' && end > studioPhotoSeconds))
          return {
            error:
              'Choose clips or photos from this project and check their trim times.',
          }
        const asset = assets.get(file) ?? sources.length
        if (!assets.has(file)) {
          assets.set(file, asset)
          sources.push(source.source)
        }
        shots.push({ asset, start, end })
      }
      const { duration } = framingBounds(shots)
      if (duration < 4 || duration > MAX_EDIT_DURATION)
        return {
          error: `Keep the timeline between 4 and ${MAX_EDIT_DURATION} seconds.`,
        }
      patch.sources = sources
      patch.remove_music = true
      patch.plan = {
        manual: true,
        decision: 'video',
        layout: 'framed',
        hook: '',
        takeaway: '',
        caption: '',
        track: null,
        reason: '',
        shots,
      }
    }
  } else if (manual) {
    return { error: 'Open a custom video project to render a manual cut.' }
  }
  if (row) {
    if (isWorking(row) || Object.keys(row.posts).length) {
      return {
        error:
          'Wait for the current edit or choose a day without a recorded post.',
      }
    }
    if (await updateDailyEdit(db, row, patch))
      return { revision: patch.revision }
  } else {
    const { error } = await db
      .from(DAILY_EDITS_TABLE)
      .insert({ ...patch, service_date: date })
    if (!error) return { revision: patch.revision }
    if (error.code !== '23505') throw error
  }
  return { error: 'This draft changed. Refresh and try again.' }
}

export async function startDailyEdit(
  db: EditDb,
  date: string,
  requestedBy: string,
) {
  let draft = await dailyEditView(db, await getDailyEdit(db, date))
  if (!draft) {
    const inputs = await dailyEditInputs(db, date)
    if (
      !inputs.some(({ sources }) =>
        sources.some(({ kind }) => kind === 'video'),
      )
    ) {
      return {
        status: 'no_cleared_clips' as const,
        revision: null,
        message:
          'No video clips with customer permission for this service date.',
      }
    }
    const queued = await queueDailyEdit(db, date, requestedBy, null)
    if (queued.revision) {
      return {
        status: 'queued' as const,
        revision: queued.revision,
        message: null,
      }
    }
    // A concurrent start or an office editor created the day's row first.
    draft = await dailyEditView(db, await getDailyEdit(db, date))
    if (!draft) throw new Error(queued.error)
  }
  return {
    status: draft.status,
    revision: draft.revision,
    message: draft.message,
  }
}
