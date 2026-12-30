import {
  findLoops,
  loopContains,
  resolveWalls,
  type PlanNode,
  type PlanWall,
} from './restoration-walls'

type Point = { x: number; y: number }
type Dimensions = { length_ft?: number; width_ft?: number } | null
type RoomShape = { corners: PlanNode[]; wallIds: string[] }
export type RoomPlacementRequest = {
  areaId: string
  wallId: string
  offsetFt: number
  rotate: boolean
  lengthFt?: number
  widthFt?: number
}

const tolerance = 0.005
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function roomDimensions(geometry: Dimensions) {
  const lengthFt = Number(geometry?.length_ft)
  const widthFt = Number(geometry?.width_ft)
  return validDimension(lengthFt) && validDimension(widthFt)
    ? { lengthFt, widthFt }
    : null
}

function validDimension(value: number) {
  return Number.isFinite(value) && value >= 0.1 && value <= 1000
}

function existingRoom(
  nodes: PlanNode[],
  walls: PlanWall[],
  areaId: string,
): RoomShape | null {
  const owned = walls
    .filter((wall) => wall.areaId === areaId)
    .sort((a, b) => a.id.localeCompare(b.id))
  if (!owned.length) return null

  const [loop] = findLoops(resolveWalls(nodes, owned))
  if (
    owned.length !== 4 ||
    loop?.length !== 4 ||
    owned.some((wall) => wall.isPartialHeight)
  ) {
    throw new Error(
      'This room has a custom outline. Use Move or resize room to position it.',
    )
  }
  const corners = loop.map((id) => nodes.find((node) => node.id === id)!)
  if (
    walls.some(
      (wall) =>
        wall.areaId !== areaId &&
        loop.some((id) => id === wall.startNodeId || id === wall.endNodeId),
    )
  ) {
    throw new Error(
      'This room shares corners with other walls. Choose another room to keep those walls in place.',
    )
  }

  const [a, b, c, d] = corners
  const length = distance(a, b)
  const width = distance(a, d)
  const along = ((b.x - a.x) * (d.x - a.x) + (b.y - a.y) * (d.y - a.y)) / length
  if (
    !validDimension(length) ||
    !validDimension(width) ||
    Math.abs(along) > 0.025 ||
    distance(c, { x: b.x + d.x - a.x, y: b.y + d.y - a.y }) > 0.025
  ) {
    throw new Error(
      'This room has a custom outline. Use Move or resize room to position it.',
    )
  }
  return { corners, wallIds: owned.map((wall) => wall.id) }
}

/** True if any part of the segment enters the open rectangle. Touching its edge is fine. */
function crossesRoom(a: Point, b: Point, length: number, depth: number) {
  let enter = 0
  let exit = 1
  for (const [start, finish, extent] of [
    [a.x, b.x, length],
    [a.y, b.y, depth],
  ]) {
    const delta = finish - start
    if (Math.abs(delta) < tolerance) {
      if (start <= tolerance || start >= extent - tolerance) return false
      continue
    }
    const near = (tolerance - start) / delta
    const far = (extent - tolerance - start) / delta
    enter = Math.max(enter, Math.min(near, far))
    exit = Math.min(exit, Math.max(near, far))
  }
  return enter < exit
}

export function buildRoomPlacement(
  nodes: PlanNode[],
  walls: PlanWall[],
  geometry: Dimensions,
  request: RoomPlacementRequest,
) {
  const existing = existingRoom(nodes, walls, request.areaId)
  const remaining = resolveWalls(
    nodes,
    walls.filter((wall) => wall.areaId !== request.areaId),
  )
  const anchor = remaining.find(
    (wall) => wall.id === request.wallId && !wall.isPartialHeight,
  )
  if (!anchor)
    throw new Error('Choose a full wall outside the room you are placing.')

  const dimensions =
    roomDimensions(geometry) ??
    roomDimensions({ length_ft: request.lengthFt, width_ft: request.widthFt })
  if (!existing && !dimensions)
    throw new Error('Enter the room’s length and width in feet.')

  // Use the room’s current outline when it has one, including any edits to its size.
  const original = existing?.corners ?? [
    { id: '', x: 0, y: 0 },
    { id: '', x: dimensions!.lengthFt, y: 0 },
    { id: '', x: dimensions!.lengthFt, y: dimensions!.widthFt },
    { id: '', x: 0, y: dimensions!.widthFt },
  ]
  const preferAdjacent = Boolean(
    existing &&
    distance(original[0], original[1]) > distance(original[0], original[3]),
  )
  const first = Number(request.rotate !== preferAdjacent)
  const [a, b, , d] = original.map((_, index) => original[(index + first) % 4])
  const length = distance(a, b)
  const depth = distance(a, d)
  const wallLength = distance(anchor.start, anchor.end)
  if (!Number.isFinite(request.offsetFt) || length > wallLength + tolerance) {
    throw new Error(
      'This side is longer than the wall. Rotate the room or choose a longer wall.',
    )
  }
  const offset = Math.max(
    0,
    Math.min(wallLength - length, request.offsetFt - length / 2),
  )
  const dx = (anchor.end.x - anchor.start.x) / wallLength
  const dy = (anchor.end.y - anchor.start.y) / wallLength
  const from = {
    x: anchor.start.x + dx * offset,
    y: anchor.start.y + dy * offset,
  }
  const loops = findLoops(remaining)
  const winding = Math.sign(
    (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x),
  )

  for (const side of [1, -1]) {
    const at = (x: number, y: number) => ({
      x: from.x + dx * x - dy * y * side,
      y: from.y + dy * x + dx * y * side,
    })
    const project = (point: Point) => ({
      x: (point.x - from.x) * dx + (point.y - from.y) * dy,
      y: ((point.y - from.y) * dx - (point.x - from.x) * dy) * side,
    })
    const center = at(length / 2, depth / 2)
    if (
      remaining.some((wall) =>
        crossesRoom(project(wall.start), project(wall.end), length, depth),
      ) ||
      loops.some((loop) => loopContains(nodes, loop, center.x, center.y))
    )
      continue

    // Keep clockwise/counterclockwise order so wall openings rotate with the room.
    const start = side === winding ? 0 : length
    const end = length - start
    const corners = [at(start, 0), at(end, 0), at(end, depth), at(start, depth)]
    return {
      corners: corners.map(({ x, y }, index) => ({
        id: existing ? original[(index + first) % 4].id : null,
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
      })),
      wallIds: existing?.wallIds ?? [],
    }
  }
  throw new Error(
    'There is a wall or room in the way. Tap another spot or rotate the room.',
  )
}
