import type {
  ClipEffect,
  DailyEditLayout,
  EditPlan,
  FrameChange,
  TimedText,
} from './shared'

export const EDIT_FPS = 30
const DISSOLVE_HALF_FRAMES = 4

export function shotTimeBounds(
  shots: Pick<EditPlan['shots'][number], 'start' | 'end'>[],
) {
  let end = 0
  return shots.map((shot) => {
    const start = end
    end += Math.round((shot.end - shot.start) * EDIT_FPS)
    return { start, end }
  })
}

export function framingBounds(shots: EditPlan['shots']) {
  const bounds = shotTimeBounds(shots)
  return {
    duration: (bounds.at(-1)?.end ?? 0) / EDIT_FPS,
    cuts: bounds.slice(1).map(({ start }) => start / EDIT_FPS),
  }
}

type TransitionPlan = Pick<EditPlan, 'shots' | 'frames' | 'dissolves'>

export function dissolveWindows({ shots, frames, dissolves }: TransitionPlan) {
  if (!dissolves?.length) return []
  const { duration, cuts } = framingBounds(shots)
  const boundaries = [
    ...new Set(
      [0, ...cuts, ...(frames ?? []).map(({ at }) => at), duration].map((at) =>
        Math.round(at * EDIT_FPS),
      ),
    ),
  ].sort((a, b) => a - b)
  const selected = [
    ...new Set(dissolves.map((at) => Math.round(at * EDIT_FPS))),
  ].sort((a, b) => a - b)
  return selected.map((at) => {
    const index = boundaries.indexOf(at)
    if (index <= 0 || index === boundaries.length - 1)
      throw new Error('Place each dissolve at a clip cut or a frame change.')
    const half = Math.min(
      DISSOLVE_HALF_FRAMES,
      Math.floor((at - boundaries[index - 1]) / 2),
      Math.floor((boundaries[index + 1] - at) / 2),
    )
    if (half < 1)
      throw new Error('Give the dissolve more room between changes.')
    return { at, half }
  })
}

export function normalizeFrameChanges(
  layout: DailyEditLayout,
  changes: FrameChange[],
  duration: number,
) {
  const end = Math.round(duration * EDIT_FPS)
  let previous = 0
  let current = layout
  const timeline: FrameChange[] = []
  for (const change of [...changes].sort((a, b) => a.at - b.at)) {
    const frame = Math.round(change.at * EDIT_FPS)
    if (frame <= previous || frame >= end) {
      throw new Error(
        'Use a different time inside the video for each frame change.',
      )
    }
    previous = frame
    if (change.layout !== current) {
      timeline.push({ at: frame / EDIT_FPS, layout: change.layout })
      current = change.layout
    }
  }
  return timeline
}

export function normalizeTimedText(cues: TimedText[], duration: number) {
  const lastFrame = Math.round(duration * EDIT_FPS)
  let previous = 0
  return [...cues]
    .sort((a, b) => a.start - b.start)
    .map((cue) => {
      const start = Math.round(cue.start * EDIT_FPS)
      const end = Math.round(cue.end * EDIT_FPS)
      if (start < previous || end > lastFrame || end - start < EDIT_FPS)
        throw new Error(
          'Give each text line at least one second inside the video, with no overlap.',
        )
      previous = end
      return { ...cue, start: start / EDIT_FPS, end: end / EDIT_FPS }
    })
}

export function normalizeClipEffects(effects: ClipEffect[], clipCount: number) {
  const seen = new Set<number>()
  for (const { clip } of effects) {
    if (clip > clipCount || seen.has(clip))
      throw new Error('Set effects once per clip in the current cut.')
    seen.add(clip)
  }
  return effects.filter(({ zoom, shadows }) => zoom || shadows)
}

export function shotFraming(plan: EditPlan) {
  const changes = (plan.frames ?? []).map(({ at, layout }) => ({
    at: Math.round(at * EDIT_FPS),
    layout,
  }))
  const cues = (plan.timedText ?? []).map(
    ({ start, end, text, animation }) => ({
      start: Math.round(start * EDIT_FPS),
      end: Math.round(end * EDIT_FPS),
      text,
      animation,
    }),
  )
  const cutaway = plan.cutaway
    ? {
        at: Math.round(plan.cutaway.at * EDIT_FPS),
        end: Math.round((plan.cutaway.at + plan.cutaway.duration) * EDIT_FPS),
        from: Math.round(plan.cutaway.from * EDIT_FPS),
      }
    : null
  const boundaries = [
    ...new Set([
      ...changes.map(({ at }) => at),
      ...cues.flatMap(({ start, end }) => [start, end]),
      ...(cutaway ? [cutaway.at, cutaway.end] : []),
    ]),
  ].sort((a, b) => a - b)
  return shotTimeBounds(plan.shots).map(({ start, end }) => {
    const points = [start, ...boundaries.filter((at) => at > start && at < end)]
    return points.map((at, index) => {
      const cue = cues.find(({ start, end }) => start <= at && end > at)
      return {
        layout:
          changes.findLast((change) => change.at <= at)?.layout ?? plan.layout,
        start: at - start,
        end: (points[index + 1] ?? end) - start,
        ...(cue?.text ? { text: cue.text } : {}),
        ...(cue?.animation && cue.animation !== 'none'
          ? {
              entrance: { style: cue.animation, elapsedFrames: at - cue.start },
            }
          : {}),
        ...(cutaway && at >= cutaway.at && at < cutaway.end
          ? { referenceFrame: cutaway.from + at - cutaway.at }
          : {}),
      }
    })
  })
}
