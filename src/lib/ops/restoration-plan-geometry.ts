import { crossesRoom } from './restoration-room-placement'
import {
  findLoops,
  loopContains,
  projectOntoWall,
  resolveWalls,
  type PlanNode,
  type PlanWall,
} from './restoration-walls'

export type Point = { x: number; y: number }
export type Closet = Point & {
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
