import { randomUUID } from 'node:crypto'
import {
  dissolveWindows,
  EDIT_FPS,
  framingBounds,
  normalizeFrameChanges,
} from './framing'
import type { DailyFramingInput } from './shared'
import {
  sourcesStillCleared,
  updateDailyEdit,
  type EditDb,
  type EditRow,
} from './store'

export async function queueReframe(
  db: EditDb,
  row: EditRow | null,
  input: DailyFramingInput,
  requestedBy: string,
) {
  if (
    !row ||
    row.revision !== input.revision ||
    row.status !== 'review' ||
    row.plan?.decision !== 'video' ||
    Object.keys(row.posts).length ||
    !(await sourcesStillCleared(db, row.service_date, row.sources))
  ) {
    return {
      error:
        'This draft changed or is unavailable for framing. Refresh and try again.',
      status: 409,
    } as const
  }
  const { duration, cuts } = framingBounds(row.plan.shots)
  let frames
  let dissolves
  try {
    frames = normalizeFrameChanges(
      input.layout,
      input.frames ?? row.plan.frames ?? [],
      duration,
    )
    const boundaries = [...cuts, ...frames.map(({ at }) => at)]
    dissolves = dissolveWindows({
      shots: row.plan.shots,
      frames,
      dissolves:
        input.dissolves ??
        row.plan.dissolves?.filter((at) => boundaries.includes(at)),
    }).map(({ at }) => at / EDIT_FPS)
  } catch (error) {
    return { error: (error as Error).message, status: 400 } as const
  }

  const queued = await updateDailyEdit(db, row, {
    revision: randomUUID(),
    requested_by: requestedBy,
    requested_at: new Date().toISOString(),
    status: 'queued',
    claim_expires_at: null,
    artifact: null,
    revision_note: null,
    layout_override: null,
    remove_music: input.removeMusic,
    plan: {
      ...row.plan,
      layout: input.layout,
      frames,
      dissolves,
      track: input.removeMusic ? null : row.plan.track,
    },
    message: null,
    approved_at: null,
    approved_by: null,
  })
  return queued
    ? ({ revision: queued.revision, status: 202 } as const)
    : ({
        error: 'This draft changed. Refresh and try again.',
        status: 409,
      } as const)
}
