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
  return loop.flatMap((origin, index) => {
    const previous = loop[(index + loop.length - 1) % loop.length]
    const next = loop[(index + 1) % loop.length]
    const sides = walls.filter(
      (w) =>
        w.areaId === areaId &&
        (w.startNodeId === origin.id || w.endNodeId === origin.id),
    )
    if (sides.length !== 2) return []
    const leg = (end: PlanNode) => {
      const wall = sides.find(
        (w) => w.startNodeId === end.id || w.endNodeId === end.id,
      )!
      const length = Math.hypot(end.x - origin.x, end.y - origin.y)
      return {
        id: wall.id,
        end,
        fromStart: wall.startNodeId === origin.id,
        length,
        x: (end.x - origin.x) / length,
        y: (end.y - origin.y) / length,
      }
    }
    const a = leg(previous),
      b = leg(next)
    // Exclude straight pivots, re-entrant corners and segments too short to split.
    if (Math.min(a.length, b.length) < 1 || cross(b, a) * winding < 0.01)
      return []
    // Give width to the more horizontal wall, independent of loop direction.
    const [width, depth] = [a, b].sort(
      (u, v) => Math.abs(v.x) - Math.abs(u.x) || u.id.localeCompare(v.id),
    )
    return [{ origin, index, loop, width, depth, widthFirst: width === a }]
  })
}
export type InsetCorner = ReturnType<typeof insetCorners>[number]

export function insetFromDrag(
  corner: InsetCorner,
  delta: Point,
  initialWidth: number,
  initialDepth: number,
) {
  const { width, depth } = corner
  const det = cross(width, depth)
  const limit = (n: number, length: number) =>
    Math.max(
      0.5,
      Math.min(Math.floor((length - 0.5) * 100) / 100, 1000, roundFeet(n)),
    )
  return {
    widthFt: limit(
      initialWidth + snapToGrid(cross(delta, depth) / det, 0.25),
      width.length,
    ),
    depthFt: limit(
      initialDepth + snapToGrid(cross(width, delta) / det, 0.25),
      depth.length,
    ),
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
    const max = Math.min(
      1000,
      Math.floor((side.length - 0.5 + 1e-6) * 100) / 100,
    )
    if (!Number.isFinite(size) || size < 0.5 || size > max)
      throw new Error(label + ' must be between 0.5 and ' + max + ' ft.')
    if (roundFeet(size) !== size)
      throw new Error('Use up to two decimal places in feet.')
    for (const o of openings.filter((o) => o.wallId === side.id)) {
      const clearance = side.fromStart
        ? o.offsetFt
        : side.length - o.offsetFt - o.widthFt
      if (size > clearance + 0.005)
        throw new Error('This cut would remove part of a door or window.')
    }
  }
  check(width, widthFt, 'Width')
  check(depth, depthFt, 'Depth')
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
  const measured = measureOutline(
    [...loop.slice(0, index), ...path, ...loop.slice(index + 1)],
    closets,
  )
  return { a, b, inside, measured }
}
