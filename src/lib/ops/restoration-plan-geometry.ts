import { crossesRoom } from './restoration-room-placement'
import {
  findLoops,
  loopContains,
  projectOntoWall,
  resolveWalls,
  snapToGrid,
  type PlanNode,
  type PlanWall,
  type ResolvedWall,
} from './restoration-walls'

export type Point = { x: number; y: number }
export type ClosetOpening = { side: number; offsetFt: number; widthFt: number }
export type MappedCloset = Closet & { areaId: string }
export type Closet = Point & {
  opening?: ClosetOpening | null
  id: string
  width: number
  depth: number
  angle: number
}
export const roundFeet = (n: number) => Math.round(n * 100) / 100

export function rotate({ x, y }: Point, angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  return { x: x * c - y * s, y: x * s + y * c }
}

export function closetCorners(c: Closet) {
  return [
    [0, 0],
    [c.width, 0],
    [c.width, c.depth],
    [0, c.depth],
  ].map(([x, y]) => {
    const offset = rotate({ x, y }, c.angle)
    return { x: c.x + offset.x, y: c.y + offset.y }
  })
}

export function closetFromDiagonal(a: Point, b: Point, angle: number) {
  const local = rotate({ x: b.x - a.x, y: b.y - a.y }, -angle)
  const origin = rotate(
    { x: Math.min(0, local.x), y: Math.min(0, local.y) },
    angle,
  )
  return {
    x: a.x + origin.x,
    y: a.y + origin.y,
    width: roundFeet(Math.abs(local.x)),
    depth: roundFeet(Math.abs(local.y)),
    angle,
  }
}

export function outline(nodes: PlanNode[], walls: PlanWall[], areaId: string) {
  const edges = resolveWalls(
    nodes,
    walls.filter((w) => w.areaId === areaId),
  )
  const [loop] = findLoops(edges)
  if (!loop || loop.length !== edges.length) return null
  return loop.map((id) => nodes.find((n) => n.id === id)!)
}

export function roomAt(nodes: PlanNode[], walls: PlanWall[], point: Point) {
  for (const id of new Set(walls.map((w) => w.areaId))) {
    if (!id) continue
    const polygon = outline(nodes, walls, id)
    if (
      polygon &&
      loopContains(
        polygon,
        polygon.map((p) => p.id),
        point.x,
        point.y,
      )
    )
      return id
  }
}

const cross = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
const edgeList = (points: Point[]) =>
  points.map((a, i) => ({ start: a, end: points[(i + 1) % points.length] }))

// Keep the sides in local order so moving or rotating a room takes its
// doorway with it. Offsets are measured clockwise from the first corner.
export function closetEdges(c: Closet): ResolvedWall[] {
  return edgeList(closetCorners(c)).map(({ start, end }, side) => ({
    start,
    end,
    id: String(side),
    startNodeId: String(side),
    endNodeId: String((side + 1) % 4),
    lengthFt: side % 2 ? c.depth : c.width,
  }))
}

type Segment = { start: Point; end: Point }
export type ClosetRun = { side: number; from: number; to: number }

// Project the drag into the closet's local axes so the opposite edge stays
// fixed even when the parent room is rotated. Ignore travel along the wall.
export function slideClosetWall(
  c: MappedCloset,
  side: number,
  drag: Point,
  boundary: Segment[],
) {
  const local = rotate(drag, -c.angle)
  const horizontal = side % 2 === 0
  const sign = side === 0 || side === 3 ? -1 : 1
  const oldSize = horizontal ? c.depth : c.width
  const change = sign * (horizontal ? local.y : local.x)
  let size = oldSize + snapToGrid(change, 0.25)

  // Snap the moving edge to a parallel room wall, even off the drawing grid.
  const edge = closetEdges(c)[side]
  const project = (p: Point) =>
    rotate({ x: p.x - edge.start.x, y: p.y - edge.start.y }, -c.angle)
  let closest = 0.26
  for (const wall of boundary) {
    const a = project(wall.start),
      b = project(wall.end)
    const normal = horizontal ? a.y : a.x
    if (Math.abs(normal - (horizontal ? b.y : b.x)) > 0.025) continue
    const along = horizontal ? [a.x, b.x] : [a.y, b.y]
    const direction = side < 2 ? 1 : -1
    const offsets = along.map((n) => n * direction)
    if (Math.min(...offsets) >= edge.lengthFt || Math.max(...offsets) <= 0)
      continue
    const distance = Math.abs(sign * normal - change)
    if (distance < closest && Math.abs(normal) > 0.005) {
      size = oldSize + sign * normal
      closest = distance
    }
  }
  size = roundFeet(Math.max(0.5, Math.min(1000, size)))
  const shift = rotate(
    { x: side === 3 ? oldSize - size : 0, y: side === 0 ? oldSize - size : 0 },
    c.angle,
  )
  return {
    ...c,
    x: c.x + shift.x,
    y: c.y + shift.y,
    width: horizontal ? c.width : size,
    depth: horizontal ? size : c.depth,
  }
}

// Subtract collinear spans, including reversed walls and walls split by a pivot.
function uncoveredRuns(edges: Segment[], covers: Segment[]) {
  const runs: ClosetRun[] = []
  for (const [side, { start, end }] of edges.entries()) {
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    if (!length) continue
    const ux = (end.x - start.x) / length,
      uy = (end.y - start.y) / length
    const along = (p: Point) => (p.x - start.x) * ux + (p.y - start.y) * uy
    const away = (p: Point) =>
      Math.abs((p.x - start.x) * uy - (p.y - start.y) * ux)
    const covered: [number, number][] = []
    for (const wall of covers) {
      if (away(wall.start) > 0.025 || away(wall.end) > 0.025) continue
      const a = along(wall.start),
        b = along(wall.end)
      const lo = Math.max(0, Math.min(a, b)),
        hi = Math.min(length, Math.max(a, b))
      if (hi - lo > 0.005) covered.push([lo, hi])
    }
    let cursor = 0
    covered.sort((a, b) => a[0] - b[0])
    covered.push([length, length])
    for (const [from, to] of covered) {
      if (from - cursor > 0.005)
        runs.push({ side, from: cursor, to: from })
      cursor = Math.max(cursor, to)
    }
  }
  return runs
}

function span({ start, end }: Segment, from: number, to: number): Segment {
  const dx = end.x - start.x, dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  const point = (n: number) => ({
    x: start.x + (dx * n) / length,
    y: start.y + (dy * n) / length,
  })
  return { start: from === 0 ? start : point(from), end: to === length ? end : point(to) }
}

// Cut display segments only. The actual wall IDs, room loops, and measurements
// must survive moving a door to another side, deleting the closet, and undo.
export function cutWallAtClosetDoors(wall: Segment, gaps: Segment[]) {
  if (!gaps.length) return [wall]
  return uncoveredRuns([wall], gaps).map(({ from, to }) => span(wall, from, to))
}

export function closetSide(c: Closet, side: number): ClosetRun {
  return { side, from: 0, to: side % 2 ? c.depth : c.width }
}

export function centeredOpening(
  run: ClosetRun,
  width: number,
  center = (run.from + run.to) / 2,
) {
  const widthFt = roundFeet(Math.min(width, run.to - run.from))
  return {
    side: run.side,
    widthFt,
    offsetFt: roundFeet(
      Math.max(run.from, Math.min(run.to - widthFt, center - widthFt / 2)),
    ),
  }
}

export function openingRun(c: Closet) {
  const door = c.opening
  if (!door || !Number.isInteger(door.side) || door.side < 0 || door.side > 3) return
  const run = closetSide(c, door.side)
  if (door.offsetFt >= 0 && door.widthFt > 0 && door.offsetFt + door.widthFt <= run.to + 1e-6)
    return run
}

// Only default while creating or editing. Rendering a legacy plan must never
// invent an unmeasured opening on a customer's report.
export function fitClosetOpening(c: Closet, roomWalls: Segment[]) {
  const old = c.opening
  if (old && openingRun(c)) return old
  if (old) return centeredOpening(closetSide(c, old.side), old.widthFt)
  // Prefer a new partition by default. A deliberate tap can use any side.
  const runs = uncoveredRuns(closetEdges(c), roomWalls).filter(r => r.to - r.from >= 0.1)
  const run = runs.sort((a, b) => b.to - b.from - (a.to - a.from))[0] ??
    closetSide(c, c.width >= c.depth ? 0 : 1)
  return centeredOpening(run, Math.min(3, (run.to - run.from) * 0.8))
}

// Both the canvas and drying report use the same cut wall segments.
export function closetWalls(c: Closet, roomWalls: Segment[]) {
  const edges = closetEdges(c)
  const door = c.opening
  const gap = door && openingRun(c)
    ? span(edges[door.side], door.offsetFt, door.offsetFt + door.widthFt)
    : undefined
  const runs = uncoveredRuns(edges, gap ? [...roomWalls, gap] : roomWalls)
  const walls = runs.map(({ side, from, to }) => span(edges[side], from, to))
  const lengthFt = runs.reduce((total, r) => total + r.to - r.from, 0)
  return { walls, gap, lengthFt: roundFeet(lengthFt) }
}

export function measureOutline(points: Point[], closets: Closet[]) {
  const edges = edgeList(points)
  const nodes = points.map(({ x, y }, i) => ({ x, y, id: String(i) }))
  const loop = nodes.map((n) => n.id)
  const contains = (p: Point) =>
    loopContains(nodes, loop, p.x, p.y) ||
    edges.some(
      (edge) =>
        projectOntoWall(
          { ...edge, id: '', startNodeId: '', endNodeId: '', lengthFt: 1 },
          p.x,
          p.y,
        ).distanceFt <= 0.01,
    )
  let twiceArea = 0,
    perimeter = 0
  for (const [i, { start: a, end: b }] of edges.entries()) {
    const length = Math.hypot(a.x - b.x, a.y - b.y)
    if (length < 0.09) throw new Error('Keep the corners apart.')
    twiceArea += a.x * b.y - b.x * a.y
    perimeter += length
    for (const { start: c, end: d } of edges.slice(i + 1)) {
      if (b === c || d === a) continue
      if (
        Math.max(a.x, b.x) < Math.min(c.x, d.x) ||
        Math.min(a.x, b.x) > Math.max(c.x, d.x) ||
        Math.max(a.y, b.y) < Math.min(c.y, d.y) ||
        Math.min(a.y, b.y) > Math.max(c.y, d.y)
      )
        continue
      if (
        cross(a, b, c) * cross(a, b, d) <= 0 &&
        cross(c, d, a) * cross(c, d, b) <= 0
      )
        throw new Error('This move would cross a room wall.')
    }
  }
  if (!twiceArea)
    throw new Error('Keep the room outline open enough to measure.')
  for (const closet of closets) {
    if (closet.opening && !openingRun(closet))
      throw new Error('The doorway must fit on the selected closet wall.')
    const corners = closetCorners(closet)
    // Also test each room edge against the interior of the rectangle.
    // Four inside corners alone would allow a closet across a concave notch.
    const local = (p: Point) =>
      rotate({ x: p.x - closet.x, y: p.y - closet.y }, -closet.angle)
    if (
      !corners.every(contains) ||
      edges.some(({ start, end }) =>
        crossesRoom(local(start), local(end), closet.width, closet.depth),
      )
    )
      throw new Error('Keep the entire closet inside the room.')
  }
  return {
    floor_sqft: roundFeet(Math.abs(twiceArea) / 2),
    plan_perimeter_ft: roundFeet(perimeter),
    plan_closets: closets,
  }
}
