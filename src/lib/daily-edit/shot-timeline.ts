import { EDIT_FPS, normalizeFrameChanges, shotTimeBounds } from './framing'
import {
  MAX_EDIT_DURATION,
  MAX_FRAME_CHANGES,
  type EditChange,
  type EditableShot,
  type EditPlan,
  type ReviewShot,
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
    const length = next.end - next.start
    const offset = toFrame(start - original[clip - 1]!.start)
    const first = Math.min(length, Math.max(0, -offset))
    const last = Math.max(first, Math.min(length, old.end - old.start - offset))
    const from = Math.min(
      old.end,
      Math.max(old.start, old.start + offset + first),
    )
    return {
      from,
      to: from + last - first,
      at: next.start + first,
      start: next.start,
      end: next.end,
    }
  })
}

export type TrimMode = 'ripple' | 'roll'

export function trimShotEdge<T extends ReviewShot>(
  originals: ReviewShot[],
  shots: T[],
  index: number,
  edge: 'start' | 'end',
  requested: number,
  mode: TrimMode,
  clamp: boolean,
) {
  const shot = shots[index]!
  const otherIndex = index + (edge === 'start' ? -1 : 1)
  const neighbor = mode === 'roll' ? shots[otherIndex] : undefined
  const otherEdge = edge === 'start' ? 'end' : 'start'
  if (mode === 'roll' && !neighbor)
    throw new Error('Roll cut works at a join between two shots.')

  function range(i: number, side: 'start' | 'end', moving: number) {
    const current = shots[i]!
    const original = originals[current.clip - 1]!
    const siblings = shots.filter(
      ({ clip }, at) => clip === current.clip && at !== i && at !== moving,
    )
    return side === 'start'
      ? ([
          Math.max(
            original.sourceDuration === undefined ? original.start : 0,
            ...siblings
              .filter(({ end }) => end <= current.start)
              .map(({ end }) => end),
          ),
          current.end - 0.5,
        ] as const)
      : ([
          current.start + 0.5,
          Math.min(
            original.sourceDuration ?? original.end,
            ...siblings
              .filter(({ start }) => start >= current.end)
              .map(({ start }) => start),
          ),
        ] as const)
  }

  const [low, high] = range(index, edge, neighbor ? otherIndex : -1)
  const [min, max] = neighbor
    ? range(otherIndex, otherEdge, index)
    : [-Infinity, Infinity]
  const duration = (shotTimeBounds(shots).at(-1)?.end ?? 0) / EDIT_FPS
  const minLengthDelta = 4 - duration
  const maxLengthDelta = MAX_EDIT_DURATION - duration
  const minDelta = Math.max(
    low - shot[edge],
    neighbor
      ? min - neighbor[otherEdge]
      : edge === 'end'
        ? minLengthDelta
        : -maxLengthDelta,
  )
  const maxDelta = Math.min(
    high - shot[edge],
    neighbor
      ? max - neighbor[otherEdge]
      : edge === 'end'
        ? maxLengthDelta
        : -minLengthDelta,
  )
  const requestedDelta = requested - shot[edge]
  if (!Number.isFinite(requestedDelta) || minDelta > maxDelta)
    throw new Error('Enter a time inside the available footage.')
  let delta = Math.min(maxDelta, Math.max(minDelta, requestedDelta))
  if (!clamp && Math.abs(requestedDelta - delta) > 1e-8)
    throw new Error(
      neighbor
        ? 'This join is at its available trim limit. Try Ripple trim to change the total length.'
        : 'Keep the trim within the available footage and the video between 4 and 40 seconds.',
    )
  if (neighbor) {
    const first = Math.ceil((minDelta - 1e-8) * EDIT_FPS)
    const last = Math.floor((maxDelta + 1e-8) * EDIT_FPS)
    delta = toSeconds(Math.min(last, Math.max(first, toFrame(delta))))
  }
  if (Math.abs(delta) < 1e-8) return shots
  return shots.map((item, i) => {
    if (i === index) return { ...item, [edge]: item[edge] + delta }
    if (neighbor && i === otherIndex)
      return { ...item, [otherEdge]: item[otherEdge] + delta }
    return item
  })
}

// Keep timed edits on their original footage, including cues over an intact cut.
// If a range is split by reordering, keep its longest continuous piece.
export function longestRetainedRange(
  spans: ReturnType<typeof mapShotSpans>,
  start: number,
  end: number,
  bridgeRestoredFootage = false,
) {
  const ranges: {
    start: number
    end: number
    sourceStart: number
    sourceEnd: number
    shot: number
  }[] = []
  for (const [shot, { from, to, at }] of spans.entries()) {
    const sourceStart = Math.max(start, from)
    const sourceEnd = Math.min(end, to)
    if (sourceEnd <= sourceStart) continue
    const rangeStart = at + sourceStart - from
    const rangeEnd = at + sourceEnd - from
    const previous = ranges.at(-1)
    if (
      previous?.sourceEnd === sourceStart &&
      (previous.end === rangeStart ||
        (bridgeRestoredFootage && previous.shot === shot - 1))
    ) {
      previous.end = rangeEnd
      previous.sourceEnd = sourceEnd
      previous.shot = shot
    } else {
      ranges.push({
        start: rangeStart,
        end: rangeEnd,
        sourceStart,
        sourceEnd,
        shot,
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
  if (removed < 0) parts.push(`Extended ${toSeconds(-removed).toFixed(2)}s`)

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
            shot.end !== original[changed]!.end
            ? range.end
            : range.start,
        )
  return {
    summary: parts.length
      ? parts.join(' · ')
      : changed >= 0
        ? 'Adjusted trim'
        : 'Updated edit settings',
    at,
  }
}

export function reviseShots(
  plan: EditPlan,
  edits: EditableShot[],
  sourceDurations: (number | undefined)[] = [],
): EditPlan {
  const original = plan.shots
  if (!edits.length || edits.length > 8)
    throw new Error('Keep between one and eight shots in the cut.')

  const shots = edits.map(({ clip, start, end }) => {
    const previous = original[clip - 1]
    const sourceDuration = previous && sourceDurations[previous.asset]
    if (
      !previous ||
      start < (sourceDuration === undefined ? previous.start : 0) - 1e-8 ||
      end > (sourceDuration ?? previous.end) + 1e-8 ||
      end - start < 0.5 - 1e-8
    ) {
      throw new Error(
        sourceDuration === undefined
          ? 'Keep each trim inside its current shot and at least half a second long.'
          : 'Keep each trim inside the available source footage and at least half a second long.',
      )
    }
    return {
      asset: previous.asset,
      start: Math.max(sourceDuration === undefined ? previous.start : 0, start),
      end: Math.min(sourceDuration ?? previous.end, end),
    }
  })
  const newBounds = shotTimeBounds(shots)
  const duration = toSeconds(newBounds.at(-1)!.end)
  if (duration < 4 || duration > MAX_EDIT_DURATION)
    throw new Error('Keep the video between four seconds and 40 seconds.')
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
  const originalBounds = shotTimeBounds(original)
  const initialFrame = (index: number) =>
    Math.min(
      spans[index]!.from,
      originalBounds[edits[index]!.clip - 1]!.end - 1,
    )
  const layout = layoutAt(initialFrame(0))
  const frames = normalizeFrameChanges(
    layout,
    spans.flatMap(({ from, to, at, start }, index) => [
      ...(start
        ? [{ at: toSeconds(start), layout: layoutAt(initialFrame(index)) }]
        : []),
      ...oldFrames
        .filter((change) => change.at > from && change.at < to)
        .map((change) => ({ ...change, at: toSeconds(at + change.at - from) })),
    ]),
    duration,
  )
  if (frames.length > MAX_FRAME_CHANGES)
    throw new Error('Remove a framing change before reordering these shots.')

  const oldDissolves = new Set((plan.dissolves ?? []).map(toFrame))
  const dissolves = spans.flatMap(({ from, to, at, start }, index) => {
    const previous = spans[index - 1]
    const clip = edits[index]!.clip
    const oldJoin = originalBounds[clip - 1]!.start
    const keepJoin =
      index > 0 &&
      edits[index - 1]!.clip === clip - 1 &&
      oldDissolves.has(oldJoin)
    return [
      ...(keepJoin ? [toSeconds(start)] : []),
      ...[...oldDissolves]
        .filter(
          (frame) =>
            frame < to &&
            (frame > from ||
              (!keepJoin &&
                frame === from &&
                previous?.to === from &&
                at === start)),
        )
        .map((frame) => toSeconds(at + frame - from)),
    ]
  })
  const boundaries = [
    ...new Set([
      0,
      ...frames.map(({ at }) => toFrame(at)),
      ...newBounds.map(({ end }) => end),
    ]),
  ].sort((a, b) => a - b)

  const timedText = (plan.timedText ?? []).flatMap(({ start, end, text }) => {
    const range = longestRetainedRange(
      spans,
      toFrame(start),
      toFrame(end),
      true,
    )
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
