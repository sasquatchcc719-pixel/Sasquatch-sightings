import {
  measureOutline,
  outline,
  roundFeet,
  type Closet,
  type Point,
} from './restoration-plan-geometry'
import {
  loopContains,
  snapToGrid,
  type PlanNode,
  type PlanWall,
  type WallOpening,
} from './restoration-walls'

const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x

// Work in the two incident wall directions, even when the room is rotated
// or the two walls don't meet at 90 degrees.
export function insetCorners(
  nodes: PlanNode[],
  walls: PlanWall[],
  areaId: string,
) {
  const loop = outline(nodes, walls, areaId)
  if (!loop) return []
  const winding = Math.sign(
    loop.reduce((sum, a, i) => sum + cross(a, loop[(i + 1) % loop.length]), 0),
  )
  const edges = loop.map((node, i) => {
    const next = loop[(i + 1) % loop.length]
    return walls.find(
      (w) =>
        w.areaId === areaId &&
        ((w.startNodeId === node.id && w.endNodeId === next.id) ||
          (w.startNodeId === next.id && w.endNodeId === node.id)),
    )!
  })
  return loop.flatMap((origin, index) => {
    // A pivot splits a wall into records, but only a bend ends the run.
    // Check against the entire line to avoid following a gradual curve.
    const leg = (step: -1 | 1) => {
      const segments: {
        id: string
        end: PlanNode
        fromStart: boolean
        startFt: number
        endFt: number
      }[] = []
      let i = index
      let length = 0
      for (let n = 1; n < loop.length; n++) {
        const j = (i + step + loop.length) % loop.length
        const end = loop[j]
        const dx = end.x - origin.x,
          dy = end.y - origin.y
        const endFt = Math.hypot(dx, dy)
        if (endFt <= length) break
        // Coordinates are stored to hundredths of a foot.
        if (
          segments.some(
            (s) =>
              Math.abs(dx * (s.end.y - origin.y) - dy * (s.end.x - origin.x)) >
              0.01 * endFt,
          )
        )
          break
        const wall = edges[step === 1 ? i : j]
        segments.push({
          id: wall.id,
          end,
          fromStart: wall.startNodeId === loop[i].id,
          startFt: length,
          endFt,
        })
        length = endFt
        i = j
      }
      const end = loop[i]
      return {
        segments,
        end,
        length,
        x: (end.x - origin.x) / length,
        y: (end.y - origin.y) / length,
      }
    }
    const a = leg(-1),
      b = leg(1)
    // Exclude straight pivots, re-entrant corners and segments too short to split.
    if (Math.min(a.length, b.length) < 1 || cross(b, a) * winding < 0.01)
      return []
    // Give width to the more horizontal wall, independent of loop direction.
    const [width, depth] = [a, b].sort(
      (u, v) =>
        Math.abs(v.x) - Math.abs(u.x) ||
        u.segments[0].id.localeCompare(v.segments[0].id),
    )
    return [{ origin, index, loop, width, depth, widthFirst: width === a }]
  })
}
export type InsetCorner = ReturnType<typeof insetCorners>[number]

const maxInset = (length: number) =>
  Math.min(1000, Math.floor((length - 0.5 + 1e-6) * 100) / 100)

export function insetFromDrag(
  corner: InsetCorner,
  delta: Point,
  initialWidth: number,
  initialDepth: number,
) {
  const { width, depth } = corner
  const det = cross(width, depth)
  const limit = (n: number, length: number) =>
    Math.max(0.5, Math.min(maxInset(length), roundFeet(n)))
  // Use the same one-inch increments shown on the wall labels. Keep a
  // typed dimension untouched when dragging along the other axis.
  const move = (start: number, change: number, length: number) => {
    const deltaFt = snapToGrid(change, 1 / 12)
    return limit(deltaFt ? snapToGrid(start + deltaFt, 1 / 12) : start, length)
  }
  return {
    widthFt: move(initialWidth, cross(delta, depth) / det, width.length),
    depthFt: move(initialDepth, cross(width, delta) / det, depth.length),
  }
}

export function insetPreview(
  corner: InsetCorner,
  widthFt: number,
  depthFt: number,
  openings: Pick<WallOpening, 'wallId' | 'offsetFt' | 'widthFt'>[],
  closets: Closet[],
) {
  const { origin, width, depth, loop, index, widthFirst } = corner
  function check(side: typeof width, size: number, label: string) {
    const max = maxInset(side.length)
    if (!Number.isFinite(size) || size < 0.5 || size > max)
      throw new Error(label + ' must be between 0.5 and ' + max + ' ft.')
    if (roundFeet(size) !== size)
      throw new Error('Use up to two decimal places in feet.')
    // Consume only pivots reached by this cut. Absorb a sliver shorter
    // than the minimum wall length into the next straight section.
    const kept = side.segments.findIndex((s) => s.endFt - size >= 0.09 - 1e-6)
    const segment = side.segments[kept]
    const removed = side.segments.slice(0, kept)
    for (const o of openings) {
      if (removed.some((s) => s.id === o.wallId))
        throw new Error('This cut would remove part of a door or window.')
      if (o.wallId !== segment.id) continue
      const clearance = segment.fromStart
        ? segment.startFt + o.offsetFt
        : segment.endFt - o.offsetFt - o.widthFt
      if (size > clearance + 0.005)
        throw new Error('This cut would remove part of a door or window.')
    }
    return { segment, removed, trimFt: size - segment.startFt }
  }
  const widthCut = check(width, widthFt, 'Width')
  const depthCut = check(depth, depthFt, 'Depth')
  const at = (w: number, d: number) => ({
    x: roundFeet(origin.x + width.x * w + depth.x * d),
    y: roundFeet(origin.y + width.y * w + depth.y * d),
  })
  const a = at(widthFt, 0),
    b = at(0, depthFt),
    inside = at(widthFt, depthFt)
  if (
    !loopContains(
      loop,
      loop.map((n) => n.id),
      inside.x,
      inside.y,
    )
  )
    throw new Error('Keep the inset inside the room.')
  const path = widthFirst ? [a, inside, b] : [b, inside, a]
  const removed = [...widthCut.removed, ...depthCut.removed]
  const skipped = new Set(removed.map((s) => s.end.id))
  const measured = measureOutline(
    [
      ...loop.slice(0, index).filter((n) => !skipped.has(n.id)),
      ...path,
      ...loop.slice(index + 1).filter((n) => !skipped.has(n.id)),
    ],
    closets,
  )
  return { a, b, inside, measured, widthCut, depthCut }
}
