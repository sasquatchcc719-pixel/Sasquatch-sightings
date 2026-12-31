import type { PlanSnapshot } from './restoration-plan-edits'
import {
  measureOutline,
  outline,
  roundFeet,
  type Point,
} from './restoration-plan-geometry'
import {
  findNodeNear,
  loopContains,
  projectOntoWall,
  resolveWalls,
  snapToGrid,
  wallNear,
  type PlanNode,
  type PlanWall,
  type ResolvedWall,
} from './restoration-walls'

const key = (p: Point) => p.x + ',' + p.y
const distance = (p: Point, q: Point) => Math.hypot(q.x - p.x, q.y - p.y)
const turn = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
const onLine = (a: Point, b: Point, p: Point) =>
  Math.abs(turn(a, b, p)) <= 0.012 * distance(a, b)
const samePoint = (a: Point, b: Point) => key(a) === key(b)

export function drawPoint(
  nodes: PlanNode[],
  walls: ResolvedWall[],
  x: number,
  y: number,
  reach = 0.4,
) {
  const snap = (p: Point) => {
    const corner = findNodeNear(nodes, p.x, p.y, 0.4)
    return corner ? { x: corner.x, y: corner.y } : p
  }
  // Give endpoints a wider touch target, capped below a nine-inch return.
  const hit = wallNear(walls, x, y, reach)
  if (reach > 0.4) {
    const corner = findNodeNear(nodes, x, y, Math.min(0.7, reach))
    if (corner) return { x: corner.x, y: corner.y }
  }
  if (!hit)
    return snap({
      x: roundFeet(snapToGrid(x, 1 / 12)),
      y: roundFeet(snapToGrid(y, 1 / 12)),
    })
  const { wall, offsetFt } = hit
  if (!wall.lengthFt) return wall.start
  const t = snapToGrid(offsetFt, 1 / 12) / wall.lengthFt
  return snap({
    x: roundFeet(wall.start.x + t * (wall.end.x - wall.start.x)),
    y: roundFeet(wall.start.y + t * (wall.end.y - wall.start.y)),
  })
}

// At a T-junction there is no single angle to display.
export function cornerAngle(walls: ResolvedWall[], corner: PlanNode) {
  const ends = walls.flatMap((w) =>
    w.startNodeId === corner.id
      ? [w.end]
      : w.endNodeId === corner.id
        ? [w.start]
        : [],
  )
  if (ends.length !== 2 || ends.some((p) => samePoint(p, corner))) return null
  const [a, b] = ends
  const dot =
    (a.x - corner.x) * (b.x - corner.x) + (a.y - corner.y) * (b.y - corner.y)
  const radians = Math.atan2(Math.abs(turn(corner, a, b)), dot)
  return Math.round((radians * 1800) / Math.PI) / 10
}

// Project the drag onto the local wall axes, including in rotated rooms.
// Only the length changes as a finger drifts sideways. To close a room,
// intersect that ray with the target wall instead of projecting onto it
// a second time, which would tilt the new wall.
export function squareEnd(
  walls: ResolvedWall[],
  start: Point,
  finger: Point,
  reach = 0.4,
): Point {
  const dx = finger.x - start.x,
    dy = finger.y - start.y
  let ux = 1,
    uy = 0,
    best = -1
  const consider = (x: number, y: number) => {
    const projection = dx * x + dy * y
    if (Math.abs(projection) <= best) return
    best = Math.abs(projection)
    ux = projection < 0 ? -x : x
    uy = projection < 0 ? -y : y
  }
  for (const w of walls) {
    if (!w.lengthFt || projectOntoWall(w, start.x, start.y).distanceFt > 0.01)
      continue
    const length = distance(w.start, w.end)
    const x = (w.end.x - w.start.x) / length,
      y = (w.end.y - w.start.y) / length
    consider(-y, x)
    if (samePoint(start, w.start) || samePoint(start, w.end)) consider(x, y)
  }
  if (best < 0) {
    consider(1, 0)
    consider(0, 1)
  }
  const at = (length: number) => ({
    x: roundFeet(start.x + ux * length),
    y: roundFeet(start.y + uy * length),
  })
  if (best < 0.45) return at(snapToGrid(best, 1 / 12))
  let nearest = Infinity,
    length = snapToGrid(best, 1 / 12)
  const target = (t: number) => {
    const delta = Math.abs(t - best)
    if (t >= 0.495 && delta <= reach && delta < nearest) {
      nearest = delta
      length = t
    }
  }
  const along = (p: Point) => (p.x - start.x) * ux + (p.y - start.y) * uy
  const across = (p: Point) => (p.y - start.y) * ux - (p.x - start.x) * uy
  for (const w of walls) {
    const a = across(w.start),
      b = across(w.end)
    if (Math.abs(a) <= 0.012) target(along(w.start))
    if (Math.abs(b) <= 0.012) target(along(w.end))
    if (a * b < 0 && Math.abs(a - b) > 0.012)
      target(along(w.start) + (a / (a - b)) * (along(w.end) - along(w.start)))
  }
  // Align opposite corners before the last side of a hand-drawn rectangle.
  if (!Number.isFinite(nearest)) {
    for (const w of walls) {
      if (w.areaId) continue
      target(along(w.start))
      target(along(w.end))
    }
  }
  return at(length)
}

// A new wall can end partway along a saved wall. Split it for tracing and
// dimensions only. The adjoining room and its openings keep their own edges.
export function wallSections(walls: ResolvedWall[], extra: Point[] = []) {
  const points = new Map<string, Point>()
  for (const p of [...walls.flatMap((w) => [w.start, w.end]), ...extra])
    points.set(key(p), p)
  return walls.flatMap((wall) => {
    const cuts = [...points.values()]
      .filter(
        (p) =>
          onLine(wall.start, wall.end, p) &&
          distance(wall.start, p) + distance(p, wall.end) <
            wall.lengthFt + 0.01,
      )
      .sort((a, b) => distance(wall.start, a) - distance(wall.start, b))
    return cuts.slice(1).map((end, i) => ({ wall, start: cuts[i], end }))
  })
}
type Section = ReturnType<typeof wallSections>[number]
type Edge = { start: Point; end: Point; section: Section }
const directed = (e: Edge) => key(e.start) + '>' + key(e.end)
const angle = (e: Edge) => Math.atan2(e.end.y - e.start.y, e.end.x - e.start.x)

function overlaps(points: Point[], existing: PlanNode[]) {
  // Test just inside each clockwise face. Shared boundary points alone
  // are ambiguous for a point-in-polygon test.
  const inside = (a: Point[], b: Point[]) => {
    const polygon = b.map((p, i) => ({ ...p, id: String(i) }))
    const ids = polygon.map((n) => n.id)
    return a.some((p, i) => {
      const q = a[(i + 1) % a.length],
        step = 0.02 / distance(p, q)
      return loopContains(
        polygon,
        ids,
        (p.x + q.x) / 2 - (q.y - p.y) * step,
        (p.y + q.y) / 2 + (q.x - p.x) * step,
      )
    })
  }
  const room = signedArea(existing) > 0 ? existing : [...existing].reverse()
  return inside(points, room) || inside(room, points)
}
function signedArea(points: Point[]) {
  return (
    points.reduce(
      (sum, p, i) =>
        sum + turn({ x: 0, y: 0 }, p, points[(i + 1) % points.length]),
      0,
    ) / 2
  )
}
export function crosses(a: Point, b: Point, c: Point, d: Point) {
  if (onLine(a, b, c) || onLine(a, b, d) || onLine(c, d, a) || onLine(c, d, b))
    return false
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0
}

export function drawnRooms(nodes: PlanNode[], walls: PlanWall[]) {
  const full = walls.filter((w) => !w.isPartialHeight)
  const resolved = resolveWalls(nodes, full)
  const sections = wallSections(resolved)
  const rooms = [...new Set(full.map((w) => w.areaId))].flatMap((id) => {
    const polygon = id && outline(nodes, full, id)
    return polygon ? [polygon] : []
  })
  const outgoing = new Map<string, Edge[]>()
  // Trace the smallest enclosed faces, even when two rooms touch. A
  // first-loop search can instead return the perimeter of both rooms.
  for (const section of sections) {
    for (const [start, end] of [
      [section.start, section.end],
      [section.end, section.start],
    ]) {
      const list = outgoing.get(key(start)) ?? []
      const duplicate = list.find((e) => samePoint(e.end, end))
      if (!duplicate) list.push({ start, end, section })
      else if (section.wall.areaId) duplicate.section = section
      outgoing.set(key(start), list)
    }
  }
  for (const edges of outgoing.values())
    edges.sort((a, b) => angle(a) - angle(b))
  const visited = new Set<string>()
  const found = []
  for (const edges of outgoing.values())
    for (const first of edges) {
      if (visited.has(directed(first))) continue
      let edge = first
      const walk: Edge[] = []
      do {
        visited.add(directed(edge))
        walk.push(edge)
        const next = outgoing.get(key(edge.end))!
        const back = next.findIndex((e) => samePoint(e.end, edge.start))
        edge = next[(back + next.length - 1) % next.length]
      } while (edge !== first)
      // A dangling partition gets visited in both directions.
      const boundary = new Set<Section>()
      for (const { section } of walk) {
        if (boundary.has(section)) boundary.delete(section)
        else boundary.add(section)
      }
      const loop = walk.filter((e) => boundary.has(e.section))
      if (loop.length < 3) continue
      // The final gap between adjoining rooms may have no unclaimed
      // walls left. Only skip a perimeter owned by a single room.
      const owners = new Set(loop.map((e) => e.section.wall.areaId))
      if (owners.size === 1 && loop[0].section.wall.areaId) continue
      if (
        loop.some(
          (e, i) => !samePoint(e.end, loop[(i + 1) % loop.length].start),
        )
      )
        continue
      const points = loop.map((e) => e.start)
      if (
        signedArea(points) <= 0 ||
        new Set(points.map(key)).size !== points.length
      )
        continue
      if (
        loop.some((e) =>
          resolved.some((w) => crosses(e.start, e.end, w.start, w.end)),
        )
      )
        continue
      if (rooms.some((r) => overlaps(points, r))) continue
      try {
        const measured = measureOutline(points, [])
        const outlineKey = loop.map(directed).sort().join(';')
        found.push({
          key: outlineKey,
          points,
          edges: loop.map((e) => e.section),
          ...measured,
        })
      } catch {
        /* An incomplete or crossing outline is still just walls. */
      }
    }
  return found
}
export type DrawnRoom = ReturnType<typeof drawnRooms>[number]

// Use independent corners on each side of a common wall, just like Attach.
// Reuse freehand walls and their openings, leaving unclaimed lengths in place.
export function assignOutline(
  plan: PlanSnapshot,
  face: DrawnRoom,
  areaId: string,
) {
  const ids = new Map<string, string>()
  for (const { x, y } of face.points) {
    const id = crypto.randomUUID()
    ids.set(key({ x, y }), id)
    plan.nodes.push({ id, x, y })
  }
  const corner = (p: Point) => ids.get(key(p))!
  const manual = new Set<string>()
  for (const { start, end, wall } of face.edges) {
    if (!wall.areaId) {
      manual.add(wall.id)
      continue
    }
    for (const o of plan.openings.filter((o) => o.wall_id === wall.id)) {
      if (
        [start, end].some((p) => {
          const offset = distance(wall.start, p)
          return (
            offset > o.offset_ft + 0.01 &&
            offset < o.offset_ft + o.width_ft - 0.01
          )
        })
      )
        throw new Error('Move the corner clear of the door or window.')
    }
    plan.walls.push({
      id: crypto.randomUUID(),
      start_node_id: corner(start),
      end_node_id: corner(end),
      area_id: areaId,
      is_partial_height: false,
    })
  }
  const originalNodes = new Set<string>()
  for (const wallId of manual) {
    const source = plan.walls.find((w) => w.id === wallId)!
    originalNodes.add(source.start_node_id)
    originalNodes.add(source.end_node_id)
    const selected = face.edges.filter((e) => e.wall.id === wallId)
    const wall = selected[0].wall
    const parts = wallSections(
      [wall],
      selected.flatMap((s) => [s.start, s.end]),
    )
    const openings = plan.openings.filter((o) => o.wall_id === wallId)
    const oldNode = (p: Point) => plan.nodes.find((n) => samePoint(n, p))!.id
    const pieces = parts.map(({ start, end }, i) => {
      const claimed = selected.some(
        (s) => samePoint(s.start, start) && samePoint(s.end, end),
      )
      const node = claimed ? corner : oldNode
      const piece = {
        ...source,
        id: i ? crypto.randomUUID() : source.id,
        start_node_id: node(start),
        end_node_id: node(end),
        area_id: claimed ? areaId : null,
      }
      return {
        piece,
        from: roundFeet(distance(wall.start, start)),
        to: roundFeet(distance(wall.start, end)),
      }
    })
    for (const opening of openings) {
      const part = pieces.find(
        (p) =>
          p.from <= opening.offset_ft &&
          p.to + 0.005 >= opening.offset_ft + opening.width_ft,
      )
      if (!part) throw new Error('Move the corner clear of the door or window.')
      opening.wall_id = part.piece.id
      opening.offset_ft = roundFeet(opening.offset_ft - part.from)
    }
    Object.assign(source, pieces[0].piece)
    plan.walls.push(...pieces.slice(1).map((p) => p.piece))
  }
  const used = new Set(
    plan.walls.flatMap((w) => [w.start_node_id, w.end_node_id]),
  )
  plan.nodes = plan.nodes.filter(
    (n) => !originalNodes.has(n.id) || used.has(n.id),
  )
}
