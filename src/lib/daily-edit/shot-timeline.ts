import { EDIT_FPS, normalizeFrameChanges, shotTimeBounds } from './framing'
import {
  MAX_FRAME_CHANGES,
  type EditChange,
  type EditableShot,
  type EditPlan,
} from './shared'

const toFrame = (seconds: number) => Math.round(seconds * EDIT_FPS)
const toSeconds = (frame: number) => frame / EDIT_FPS

export function mapShotSpans(
  original: Pick<EditableShot, 'start' | 'end'>[],
  edits: EditableShot[],
) {
  const oldBounds = shotTimeBounds(original)
  const newBounds = shotTimeBounds(edits)
  return edits.map(({ clip, start }, index) => {
    const old = oldBounds[clip - 1]!
    const next = newBounds[index]!
    const from = Math.min(
      old.end - (next.end - next.start),
      old.start + toFrame(start - original[clip - 1]!.start),
    )
    return { from, to: from + next.end - next.start, at: next.start }
  })
}

// Keep timed edits on their original footage, including cues over an intact cut.
// If a range is split by reordering, keep its longest continuous piece.
export function longestRetainedRange(
  spans: ReturnType<typeof mapShotSpans>,
  start: number,
  end: number,
) {
  const ranges: {
    start: number
    end: number
    sourceStart: number
    sourceEnd: number
  }[] = []
  for (const { from, to, at } of spans) {
    const sourceStart = Math.max(start, from)
    const sourceEnd = Math.min(end, to)
    if (sourceEnd <= sourceStart) continue
    const rangeStart = at + sourceStart - from
    const rangeEnd = at + sourceEnd - from
    const previous = ranges.at(-1)
    if (previous?.end === rangeStart && previous.sourceEnd === sourceStart) {
      previous.end = rangeEnd
      previous.sourceEnd = sourceEnd
    } else {
      ranges.push({
        start: rangeStart,
        end: rangeEnd,
        sourceStart,
        sourceEnd,
      })
    }
  }
  return ranges.sort((a, b) => b.end - b.start - (a.end - a.start))[0]
}

export function cutPlaybackRanges(
  spans: ReturnType<typeof mapShotSpans>,
  at: number,
) {
  const center = toFrame(at)
  const start = center - EDIT_FPS * 2.5
  const end = center + EDIT_FPS * 2.5
  const ranges: { start: number; end: number }[] = []
  for (const span of spans) {
    const first = Math.max(span.at, start)
    const last = Math.min(span.at + span.to - span.from, end)
    if (last <= first) continue
    const range = {
      start: toSeconds(span.from + first - span.at),
      end: toSeconds(span.from + last - span.at),
    }
    const previous = ranges.at(-1)
    if (previous?.end === range.start) previous.end = range.end
    else ranges.push(range)
  }
  return ranges
}

export function describeShotEdit(
  original: Pick<EditableShot, 'start' | 'end'>[],
  edits: EditableShot[],
): EditChange {
  const counts = original.map(
    (_, index) => edits.filter(({ clip }) => clip === index + 1).length,
  )
  const parts = [
    counts.some((count) => count > 1) && 'Split footage',
    counts.some((count) => count === 0) && 'Removed footage',
    edits.some(
      ({ clip }, index) => index > 0 && clip < edits[index - 1]!.clip,
    ) && 'Reordered shots',
  ].filter(Boolean)
  const bounds = shotTimeBounds(edits)
  const before = shotTimeBounds(original).at(-1)?.end ?? 0
  const removed = before - (bounds.at(-1)?.end ?? 0)
  if (removed > 0) parts.push(`Cut ${toSeconds(removed).toFixed(2)}s`)

  const changed = edits.findIndex(
    ({ clip, start, end }, index) =>
      clip !== index + 1 ||
      start !== original[index]?.start ||
      end !== original[index]?.end,
  )
  const shot = edits[changed]
  const range = bounds[changed]
  const at =
    !shot || !range
      ? edits.length < original.length
        ? toSeconds(bounds.at(-1)?.end ?? 0)
        : 0
      : toSeconds(
          shot.clip === changed + 1 &&
            shot.start === original[changed]?.start &&
            shot.end < original[changed]!.end
            ? range.end
            : range.start,
        )
  return {
    summary: parts.length ? parts.join(' · ') : 'Updated edit settings',
    at,
  }
}

export function reviseShots(plan: EditPlan, edits: EditableShot[]): EditPlan {
  const original = plan.shots
  if (!edits.length || edits.length > 8)
    throw new Error('Keep between one and eight shots in the cut.')

  const shots = edits.map(({ clip, start, end }) => {
    const previous = original[clip - 1]
    if (
      !previous ||
      start < previous.start ||
      end > previous.end ||
      end - start < 0.5
    ) {
      throw new Error(
        'Keep each trim inside its current shot and at least half a second long.',
      )
    }
    return { asset: previous.asset, start, end }
  })
  if (shots.reduce((total, { start, end }) => total + end - start, 0) < 4)
    throw new Error('Keep at least four seconds of footage in the cut.')

  const newBounds = shotTimeBounds(shots)
  const bySource = [...edits].sort(
    (a, b) => a.clip - b.clip || a.start - b.start,
  )
  if (
    bySource.some(({ clip, start }, index) => {
      const previous = bySource[index - 1]
      return previous?.clip === clip && previous.end > start
    })
  )
    throw new Error('Keep split sections of the same shot from overlapping.')

  const spans = mapShotSpans(original, edits)

  const oldFrames = (plan.frames ?? []).map(({ at, layout }) => ({
    at: toFrame(at),
    layout,
  }))
  const layoutAt = (frame: number) =>
    oldFrames.findLast(({ at }) => at <= frame)?.layout ?? plan.layout
  const layout = layoutAt(spans[0]!.from)
  const frames = normalizeFrameChanges(
    layout,
    spans.flatMap(({ from, to, at }) => [
      ...(at ? [{ at: toSeconds(at), layout: layoutAt(from) }] : []),
      ...oldFrames
        .filter((change) => change.at > from && change.at < to)
        .map((change) => ({ ...change, at: toSeconds(at + change.at - from) })),
    ]),
    toSeconds(newBounds.at(-1)!.end),
  )
  if (frames.length > MAX_FRAME_CHANGES)
    throw new Error('Remove a framing change before reordering these shots.')

  const oldDissolves = new Set((plan.dissolves ?? []).map(toFrame))
  const dissolves = spans.flatMap(({ from, to, at }, index) => {
    const previous = spans[index - 1]
    return [...oldDissolves]
      .filter(
        (frame) =>
          frame < to &&
          (frame > from || (frame === from && previous?.to === from)),
      )
      .map((frame) => toSeconds(at + frame - from))
  })
  const boundaries = [
    ...new Set([
      0,
      ...frames.map(({ at }) => toFrame(at)),
      ...newBounds.map(({ end }) => end),
    ]),
  ].sort((a, b) => a - b)

  const timedText = (plan.timedText ?? []).flatMap(({ start, end, text }) => {
    const range = longestRetainedRange(spans, toFrame(start), toFrame(end))
    return range && range.end - range.start >= EDIT_FPS
      ? [{ start: toSeconds(range.start), end: toSeconds(range.end), text }]
      : []
  })
  const clipEffects = edits.flatMap(({ clip }, index) => {
    const effect = plan.clipEffects?.find((item) => item.clip === clip)
    return effect ? [{ ...effect, clip: index + 1 }] : []
  })
  const cutaway = plan.cutaway
  const cutawayStart = toFrame(cutaway?.at ?? 0)
  const cutawayRange =
    cutaway &&
    longestRetainedRange(
      spans,
      cutawayStart,
      toFrame(cutaway.at + cutaway.duration),
    )

  return {
    ...plan,
    shots,
    layout,
    frames,
    dissolves: dissolves.filter((at) => {
      const frame = toFrame(at)
      const index = boundaries.indexOf(frame)
      const before = boundaries[index - 1]
      const after = boundaries[index + 1]
      return (
        index > 0 &&
        before !== undefined &&
        after !== undefined &&
        frame - before >= 2 &&
        after - frame >= 2
      )
    }),
    timedText,
    clipEffects,
    cutaway:
      cutaway &&
      cutawayRange &&
      cutawayRange.end - cutawayRange.start >= EDIT_FPS / 2
        ? {
            id: cutaway.id,
            at: toSeconds(cutawayRange.start),
            from:
              cutaway.from + toSeconds(cutawayRange.sourceStart - cutawayStart),
            duration: toSeconds(cutawayRange.end - cutawayRange.start),
          }
        : null,
  }
}
