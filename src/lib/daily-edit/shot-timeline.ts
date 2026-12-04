import { EDIT_FPS, normalizeFrameChanges, shotTimeBounds } from './framing'
import { MAX_FRAME_CHANGES, type EditableShot, type EditPlan } from './shared'

const toFrame = (seconds: number) => Math.round(seconds * EDIT_FPS)
const toSeconds = (frame: number) => frame / EDIT_FPS

export function reviseShots(plan: EditPlan, edits: EditableShot[]): EditPlan {
  const original = plan.shots
  if (
    edits.length !== original.length ||
    new Set(edits.map(({ clip }) => clip)).size !== original.length
  ) {
    throw new Error('Include each shot in the current cut exactly once.')
  }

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

  const oldBounds = shotTimeBounds(original)
  const newBounds = shotTimeBounds(shots)
  const spans = edits.map(({ clip, start }, index) => {
    const old = oldBounds[clip - 1]!
    const next = newBounds[index]!
    const from = Math.min(
      old.end - (next.end - next.start),
      old.start + toFrame(start - original[clip - 1]!.start),
    )
    return { from, to: from + next.end - next.start, at: next.start }
  })

  // Keep timed edits on their original footage, including cues over an intact cut.
  // If a range is split by reordering, keep its longest continuous piece.
  function longestRange(start: number, end: number) {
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
    const range = longestRange(toFrame(start), toFrame(end))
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
    longestRange(cutawayStart, toFrame(cutaway.at + cutaway.duration))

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
