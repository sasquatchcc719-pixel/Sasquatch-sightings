import { randomUUID } from 'node:crypto'
import {
  dissolveWindows,
  EDIT_FPS,
  framingBounds,
  normalizeClipEffects,
  normalizeFrameChanges,
  normalizeTimedText,
} from './framing'
import { dailyEditPlan, type DailyFramingInput, type EditPlan } from './shared'
import { describeShotEdit, reviseShots } from './shot-timeline'
import { loadMusicLibrary, musicIsInSeason } from './music'
import { resolveCutaway } from './cutaways'
import {
  editSourcesStillCleared,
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
    !(await editSourcesStillCleared(db, row))
  ) {
    return {
      error:
        'This draft changed or is unavailable for framing. Refresh and try again.',
      status: 409,
    } as const
  }
  const { duration, cuts } = framingBounds(row.plan.shots)
  let plan: EditPlan
  const trackChanged =
    input.musicTrack !== undefined && input.musicTrack !== row.plan.track
  try {
    const story = { ...row.plan, ...input.story }
    if (
      !row.plan.manual &&
      (!story.hook.trim() || !story.takeaway.trim() || !story.caption.trim())
    )
      throw new Error(
        'Keep an opening, takeaway and post caption for this draft.',
      )
    const frames = normalizeFrameChanges(
      input.layout,
      input.frames ?? row.plan.frames ?? [],
      duration,
    )
    const boundaries = [...cuts, ...frames.map(({ at }) => at)]
    const dissolves =
      input.timelineDissolves !== undefined
        ? []
        : dissolveWindows({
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
    const requestedVoiceover = input.voiceover
    const previousVoiceover = row.plan.voiceover
    const voiceover =
      requestedVoiceover === undefined
        ? previousVoiceover
        : requestedVoiceover && {
            ...requestedVoiceover,
            ...(previousVoiceover?.take &&
              previousVoiceover.script === requestedVoiceover.script &&
              previousVoiceover.voice === requestedVoiceover.voice && {
                take: previousVoiceover.take,
              }),
          }
    plan = {
      ...row.plan,
      ...input.story,
      ...(input.thumbnailBrief !== undefined && {
        thumbnailBrief: input.thumbnailBrief,
      }),
      ...(input.brandCharacter !== undefined && {
        brandCharacter: input.brandCharacter,
      }),
      ...(input.story?.hook &&
        input.story.hook !== row.plan.hook && { cover: null }),
      layout: input.layout,
      frames,
      dissolves,
      ...(timedText && { timedText: normalizeTimedText(timedText, duration) }),
      ...(clipEffects && {
        clipEffects: normalizeClipEffects(clipEffects, row.plan.shots.length),
      }),
      ...(cutaway === undefined ? {} : { cutaway }),
      ...(voiceover === undefined ? {} : { voiceover }),
      track: input.musicTrack ?? row.plan.track,
      ...(trackChanged || input.musicStart !== undefined
        ? { musicStart: input.musicStart ?? 0 }
        : {}),
    }
    if (input.shots)
      plan = reviseShots(
        plan,
        input.shots,
        row.sources.map(({ duration }) => duration),
      )
    plan.change = input.shots
      ? describeShotEdit(row.plan.shots, input.shots)
      : {
          summary:
            requestedVoiceover === null
              ? 'Removed the voiceover'
              : requestedVoiceover
                ? 'Updated the voiceover'
                : input.brandCharacter !== undefined &&
                    input.brandCharacter !== (row.plan.brandCharacter ?? false)
                  ? input.brandCharacter
                    ? 'Added Sasquatch to the ending'
                    : 'Removed Sasquatch from the ending'
                  : 'Updated edit settings',
          at:
            requestedVoiceover?.at ??
            input.frames?.[0]?.at ??
            input.timedText?.[0]?.start ??
            0,
        }
    if (row.artifact) {
      plan.undo = {
        plan: dailyEditPlan.parse(row.plan),
        sources: row.sources,
        artifact: row.artifact,
        removeMusic: row.remove_music,
        musicSlot: row.music_slot,
        hasThumbnails: row.plan.hasThumbnails,
        hasYouTubeCovers: row.plan.hasYouTubeCovers,
        nanoBananaCovers: row.plan.nanoBananaCovers,
      }
    }
    const revisedDuration = framingBounds(plan.shots).duration
    if (
      voiceover &&
      (voiceover.at >= revisedDuration ||
        voiceover.at + (voiceover.take?.duration ?? 0) > revisedDuration)
    )
      throw new Error(
        'Move the voiceover earlier or shorten it to fit the video.',
      )
    plan.dissolves = dissolveWindows({
      ...plan,
      dissolves: input.timelineDissolves ?? plan.dissolves,
    }).map(({ at }) => at / EDIT_FPS)
    if (plan.timedText)
      plan.timedText = normalizeTimedText(plan.timedText, revisedDuration)
    if (plan.cutaway)
      plan.cutaway = (
        await resolveCutaway(plan.cutaway, revisedDuration)
      ).cutaway
  } catch (error) {
    return { error: (error as Error).message, status: 400 } as const
  }
  const musicStart = plan.musicStart ?? 0
  if (trackChanged || musicStart !== (row.plan.musicStart ?? 0)) {
    const music = (await loadMusicLibrary()).find(({ id }) => id === plan.track)
    if (trackChanged && (!music?.active || !musicIsInSeason(music))) {
      return {
        error: 'Choose an available soundtrack from the approved library.',
        status: 400,
      } as const
    }
    if (
      !music ||
      (music.durationSeconds
        ? Math.round(
            (musicStart + framingBounds(plan.shots).duration) * EDIT_FPS,
          ) > Math.floor(music.durationSeconds * EDIT_FPS)
        : musicStart > 0)
    ) {
      return {
        error:
          'Choose a music start with enough track left to cover the video.',
        status: 400,
      } as const
    }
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
    ? ({
        revision: queued.revision,
        change: plan.change!,
        status: 202,
      } as const)
    : ({
        error: 'This draft changed. Refresh and try again.',
        status: 409,
      } as const)
}

export async function undoDailyEdit(
  db: EditDb,
  row: EditRow | null,
  revision: string,
  requestedBy: string,
) {
  const previous = row?.plan?.undo
  if (
    !row ||
    !previous ||
    row.revision !== revision ||
    (row.status !== 'review' && row.status !== 'failed') ||
    Object.keys(row.posts).length ||
    !(await editSourcesStillCleared(db, row, previous.sources))
  ) {
    return {
      status: 409,
      error: 'The previous cut is unavailable or no longer cleared for review.',
    } as const
  }

  const change = {
    summary: 'Restored the previous cut',
    at: Math.min(
      row.plan?.change?.at ?? 0,
      framingBounds(previous.plan.shots).duration,
    ),
  }
  const restored = await updateDailyEdit(db, row, {
    revision: randomUUID(),
    status: 'review',
    requested_by: requestedBy,
    requested_at: new Date().toISOString(),
    claim_expires_at: null,
    revision_note: null,
    layout_override: null,
    plan: {
      ...previous.plan,
      change,
      hasThumbnails: previous.hasThumbnails ?? false,
      hasYouTubeCovers: previous.hasYouTubeCovers ?? false,
      ...(previous.nanoBananaCovers && {
        nanoBananaCovers: previous.nanoBananaCovers,
      }),
    },
    sources: previous.sources,
    artifact: previous.artifact,
    remove_music: previous.removeMusic,
    music_slot: previous.musicSlot,
    approved_at: null,
    approved_by: null,
    message: null,
  })
  return restored
    ? ({ status: 200, revision: restored.revision, change } as const)
    : ({
        status: 409,
        error: 'This draft changed. Refresh and try again.',
      } as const)
}
