import type { DailyEditLayout, EditPlan, FrameChange } from './shared'

export const EDIT_FPS = 30
const DISSOLVE_HALF_FRAMES = 4

export function shotTimeBounds(shots: EditPlan['shots']) {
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

export function shotFraming(plan: EditPlan) {
  const changes = (plan.frames ?? []).map(({ at, layout }) => ({
    at: Math.round(at * EDIT_FPS),
    layout,
  }))
  return shotTimeBounds(plan.shots).map(({ start, end }) => {
    const opening =
      changes.findLast((change) => change.at <= start)?.layout ?? plan.layout
    const points = [
      { at: start, layout: opening },
      ...changes.filter((change) => change.at > start && change.at < end),
    ]
    return points.map((point, index) => ({
      layout: point.layout,
      start: point.at - start,
      end: (points[index + 1]?.at ?? end) - start,
    }))
  })
}
