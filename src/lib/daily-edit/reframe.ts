import { randomUUID } from 'node:crypto'
import {
  dissolveWindows,
  EDIT_FPS,
  framingBounds,
  normalizeClipEffects,
  normalizeFrameChanges,
  normalizeTimedText,
} from './framing'
import type { DailyFramingInput, EditPlan } from './shared'
import { reviseShots } from './shot-timeline'
import { loadMusicLibrary } from './music'
import { resolveCutaway } from './cutaways'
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
  let plan: EditPlan
  try {
    const frames = normalizeFrameChanges(
      input.layout,
      input.frames ?? row.plan.frames ?? [],
      duration,
    )
    const boundaries = [...cuts, ...frames.map(({ at }) => at)]
    const dissolves = dissolveWindows({
      shots: row.plan.shots,
      frames,
      dissolves:
        input.dissolves ??
        row.plan.dissolves?.filter((at) => boundaries.includes(at)),
    }).map(({ at }) => at / EDIT_FPS)
    const timedText = input.timedText ?? row.plan.timedText
    const clipEffects = input.clipEffects ?? row.plan.clipEffects
    const cutaway =
      input.cutaway === undefined ? row.plan.cutaway : input.cutaway
    plan = {
      ...row.plan,
      ...input.story,
      layout: input.layout,
      frames,
      dissolves,
      ...(timedText && { timedText: normalizeTimedText(timedText, duration) }),
      ...(clipEffects && {
        clipEffects: normalizeClipEffects(clipEffects, row.plan.shots.length),
      }),
      ...(cutaway === undefined ? {} : { cutaway }),
      ...(input.musicStart === undefined
        ? {}
        : { musicStart: input.musicStart }),
    }
    if (input.shots) plan = reviseShots(plan, input.shots)
    const revisedDuration = framingBounds(plan.shots).duration
    plan.dissolves = dissolveWindows(plan).map(({ at }) => at / EDIT_FPS)
    if (plan.timedText)
      plan.timedText = normalizeTimedText(plan.timedText, revisedDuration)
    if (plan.cutaway)
      plan.cutaway = (
        await resolveCutaway(plan.cutaway, revisedDuration)
      ).cutaway
  } catch (error) {
    return { error: (error as Error).message, status: 400 } as const
  }
  if (
    input.musicStart !== undefined &&
    input.musicStart !== (row.plan.musicStart ?? 0)
  ) {
    const music = (await loadMusicLibrary()).find(
      ({ id }) => id === row.plan?.track,
    )
    if (
      !music?.durationSeconds ||
      input.musicStart + framingBounds(plan.shots).duration >
        music.durationSeconds
    )
      return {
        error:
          'Choose a music start with enough track left to cover the video.',
        status: 400,
      } as const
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
    plan,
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
