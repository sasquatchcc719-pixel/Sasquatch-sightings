import { z } from 'zod'
import { drawnRooms, assignOutline } from './restoration-drawn-room'
import { insetCorners, insetPreview } from './restoration-inset'
import { findNodeNear, resolveWalls, type PlanNode } from './restoration-walls'
import {
  roomDimensions,
  firstRoomCorners,
  type RoomGeometry,
} from './restoration-room-placement'
import {
  fitClosetOpening,
  measureOutline,
  outline,
  rotate,
  roundFeet,
  type Closet,
  type Point,
} from './restoration-plan-geometry'

const number = z.number().min(-999999).max(999999)
const point = z.object({ x: number, y: number })
const id = z.uuid()
const size = z.number().min(0.5).max(1000)
export const planAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('finishRoom'),
    areaId: id,
    outlineKey: z.string().min(1).max(60000),
    newRoom: z.object({
      name: z.string().trim().min(1).max(200),
      ceilingFt: z.number().min(0.1).max(1000),
    }).optional(),
  }),
  z.object({
    type: z.literal('inset'),
    areaId: id,
    nodeId: id,
    widthFt: size,
    depthFt: size,
  }),
  z.object({ type: z.literal('pivot'), wallId: id, offsetFt: number }),
  z.object({ type: z.literal('detach'), areaId: id }),
  z.object({
    type: z.literal('closet'),
    areaId: id,
    closet: point.extend({
      id: id.optional(),
      width: size,
      depth: size,
      angle: z.number(),
      opening: z
        .object({
          side: z.number().int().min(0).max(3),
          offsetFt: z.number().nonnegative(),
          widthFt: z.number().positive().max(1000),
        })
        .nullish(),
    }),
  }),
  z.object({ type: z.literal('removeCloset'), areaId: id, id }),
  z.object({
    type: z.literal('move'),
    moves: z.array(point.extend({ id, joinTo: id.optional() })).min(1).max(1000),
  }),
  z.object({
    type: z.literal('draw'),
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  }),
  z.object({ type: z.literal('deleteWall'), wallId: id }),
  z.object({
    type: z.literal('door'),
    wallId: id,
    offsetFt: number,
    kind: z.enum(['doorway', 'window']),
    widthFt: z.number().positive().max(1000),
  }),
  z.object({ type: z.literal('moveDoor'), wallId: id, id, offsetFt: number }),
  z.object({ type: z.literal('deleteDoor'), id }),
  z.object({ type: z.literal('clear') }),
  z.object({ type: z.literal('redraw') }),
  z.object({ type: z.literal('undo') }),
])
export type PlanAction = z.infer<typeof planAction>
type Area = {
  id: string
  geometry: RoomGeometry
  floor_sqft: number | null
  plan_perimeter_ft: number | null
  plan_closets: Closet[]
}
export type PlanSnapshot = {
  drawn_room?: { id: string; name: string; ceilingFt: number }
  version: string
  canUndo: boolean
  nodes: PlanNode[]
  walls: {
    id: string
    start_node_id: string
    end_node_id: string
    area_id: string | null
    is_partial_height: boolean
  }[]
  openings: {
    id: string
    wall_id: string
    offset_ft: number
    width_ft: number
    kind: string
  }[]
  areas: Area[]
}

export function planWalls(plan: PlanSnapshot) {
  return plan.walls.map((w) => ({
    id: w.id,
    startNodeId: w.start_node_id,
    endNodeId: w.end_node_id,
    areaId: w.area_id,
    isPartialHeight: w.is_partial_height,
  }))
}

function required<T>(value: T | null | undefined): T {
  if (value == null)
    throw new Error('Choose an existing room, wall or opening on this plan.')
  return value
}

// Keep closets rigid through a room translation or rotation. Resizing a room
// from a fixed corner leaves its closets in place and checks that they fit.
export function placementMeasurements(
  plan: PlanSnapshot,
  areaId: string,
  corners: (Point & { id: string | null })[],
  resize: boolean,
) {
  let closets = plan.areas.find((a) => a.id === areaId)?.plan_closets ?? []
  if (closets.length && !resize) {
    const [a, b] = corners.map((c) =>
      required(plan.nodes.find((n) => n.id === c.id)),
    )
    const [p, q] = corners
    const angle =
      Math.atan2(q.y - p.y, q.x - p.x) - Math.atan2(b.y - a.y, b.x - a.x)
    closets = closets.map((c) => {
      const offset = rotate({ x: c.x - a.x, y: c.y - a.y }, angle)
      return {
        ...c,
        x: p.x + offset.x,
        y: p.y + offset.y,
        angle: c.angle + angle,
      }
    })
  }
  return measureOutline(corners, closets)
}

export function applyPlanEdit(source: PlanSnapshot, action: PlanAction) {
  if (action.type === 'undo') return null // Only the database holds the prior snapshot.
  const plan = structuredClone(source)
  delete plan.drawn_room
  const { nodes, areas } = plan
  const touched = new Set<string>()
  const moved = new Set<string>()
  const newId = () => crypto.randomUUID()
  const node = (id: string) => required(nodes.find((n) => n.id === id))
  function addNode(p: Point) {
    const id = newId()
    nodes.push({ id, x: roundFeet(p.x), y: roundFeet(p.y) })
    return id
  }
  function addWall(start: string, end: string, areaId: string | null = null) {
    if (start === end) throw new Error('Draw a longer wall.')
    plan.walls.push({
      id: newId(),
      start_node_id: start,
      end_node_id: end,
      area_id: areaId,
      is_partial_height: false,
    })
  }
  function removeWalls(ids: Set<string>) {
    const ends = new Set(
      plan.walls
        .filter((w) => ids.has(w.id))
        .flatMap((w) => [w.start_node_id, w.end_node_id]),
    )
    plan.walls = plan.walls.filter((w) => !ids.has(w.id))
    plan.openings = plan.openings.filter((o) => !ids.has(o.wall_id))
    const kept = new Set(
      plan.walls.flatMap((w) => [w.start_node_id, w.end_node_id]),
    )
    plan.nodes = nodes.filter((n) => !ends.has(n.id) || kept.has(n.id))
  }
  switch (action.type) {
    case 'finishRoom': {
      const { areaId, newRoom, outlineKey } = action
      const face = drawnRooms(nodes, planWalls(plan)).find(r => r.key === outlineKey)
      if (!face) throw new Error('This outline is no longer available. Check the walls and try again.')
      const existing = areas.find(a => a.id === areaId)
      if (newRoom) {
        if (existing) throw new Error('This room already exists.')
        plan.drawn_room = {id:areaId,...newRoom}
        areas.push({id:areaId,geometry:null,floor_sqft:null,plan_perimeter_ft:null,plan_closets:[]})
      } else {
        if (!existing || plan.walls.some(w => w.area_id === areaId))
          throw new Error('Choose a room that is off the map.')
        // An old length and width must never replace a custom outline on redraw.
        if (existing.geometry) {
          delete existing.geometry.length_ft
          delete existing.geometry.width_ft
        }
      }
      assignOutline(plan, face, areaId)
      touched.add(areaId)
      break
    }
    case 'inset': {
      const { areaId, nodeId, widthFt, depthFt } = action
      const area = required(areas.find((a) => a.id === areaId))
      const corner = insetCorners(nodes, planWalls(plan), areaId).find(
        (c) => c.origin.id === nodeId,
      )
      if (!corner) throw new Error('Select an outside corner of a closed room.')
      const openings = plan.openings.map((o) => ({
        wallId: o.wall_id,
        offsetFt: o.offset_ft,
        widthFt: o.width_ft,
      }))
      const { a, b, inside, widthCut, depthCut } = insetPreview(
        corner,
        widthFt,
        depthFt,
        openings,
        area.plan_closets,
      )
      // Shorten only this room's edges. Leave a shared node at the original
      // location for the neighbouring room and any attached freehand wall.
      function trim({ segment, trimFt }: typeof widthCut, point: Point) {
        const wall = required(plan.walls.find((w) => w.id === segment.id))
        const end = addNode(point)
        if (segment.fromStart) {
          wall.start_node_id = end
          for (const o of plan.openings.filter((o) => o.wall_id === wall.id))
            o.offset_ft = roundFeet(o.offset_ft - trimFt)
        } else wall.end_node_id = end
        moved.add(end)
        return end
      }
      const inner = addNode(inside)
      addWall(trim(widthCut, a), inner, areaId)
      addWall(inner, trim(depthCut, b), areaId)
      removeWalls(
        new Set([...widthCut.removed, ...depthCut.removed].map((s) => s.id)),
      )
      if (
        !plan.walls.some(
          (w) => w.start_node_id === nodeId || w.end_node_id === nodeId,
        )
      )
        plan.nodes = plan.nodes.filter((n) => n.id !== nodeId)
      touched.add(areaId)
      break
    }
    case 'pivot': {
      const w = required(plan.walls.find((w) => w.id === action.wallId))
      const a = node(w.start_node_id),
        b = node(w.end_node_id)
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      const offset = roundFeet(action.offsetFt)
      if (offset < 0.5 || length - offset < 0.495)
        throw new Error('Tap at least six inches from either corner.')
      const mid = addNode({
        x: a.x + ((b.x - a.x) * offset) / length,
        y: a.y + ((b.y - a.y) * offset) / length,
      })
      const second = { ...w, id: newId(), start_node_id: mid }
      w.end_node_id = mid
      plan.walls.push(second)
      if (w.area_id) touched.add(w.area_id)
      for (const o of plan.openings.filter((o) => o.wall_id === w.id)) {
        if (o.offset_ft >= offset) {
          o.wall_id = second.id
          o.offset_ft = roundFeet(o.offset_ft - offset)
        } else if (roundFeet(o.offset_ft + o.width_ft) > offset)
          throw new Error('Place the pivot outside the door or window.')
      }
      moved.add(mid)
      break
    }
    case 'detach': {
      const area = required(areas.find((a) => a.id === action.areaId))
      const loop = required(outline(nodes, planWalls(plan), area.id))
      const others = plan.walls.filter((w) => w.area_id !== area.id)
      if (!others.length) throw new Error('This room is already on its own.')
      const fixed = new Set(
        others.flatMap((w) => [w.start_node_id, w.end_node_id]),
      )
      const dx = roundFeet(
        Math.max(...Array.from(fixed, (id) => node(id).x)) +
          3 -
          Math.min(...loop.map((n) => n.x)),
      )
      const replacements = new Map<string, string>()
      for (const n of loop) {
        const dest = { x: n.x + dx, y: n.y }
        if (fixed.has(n.id)) replacements.set(n.id, addNode(dest))
        else n.x = roundFeet(dest.x)
      }
      for (const w of plan.walls.filter((w) => w.area_id === area.id)) {
        w.start_node_id = replacements.get(w.start_node_id) ?? w.start_node_id
        w.end_node_id = replacements.get(w.end_node_id) ?? w.end_node_id
      }
      area.plan_closets.forEach((c) => (c.x += dx))
      touched.add(area.id)
      break
    }
    case 'move': {
      for (const p of action.moves) {
        const n = node(p.id)
        n.x = roundFeet(p.x)
        n.y = roundFeet(p.y)
        moved.add(p.id)
      }
      for (const w of plan.walls) {
        if (
          w.area_id &&
          (moved.has(w.start_node_id) || moved.has(w.end_node_id))
        )
          touched.add(w.area_id)
      }
      for (const area of areas.filter(
        (a) => touched.has(a.id) && a.plan_closets.length,
      )) {
        const loop = outline(nodes, planWalls(plan), area.id)
        if (loop?.every((n) => moved.has(n.id))) {
          const old = required(source.nodes.find((n) => n.id === loop[0].id))
          for (const c of area.plan_closets) {
            c.x += loop[0].x - old.x
            c.y += loop[0].y - old.y
          }
        }
      }
      break
    }
    case 'closet':
    case 'removeCloset': {
      const area = required(areas.find((a) => a.id === action.areaId))
      const list = area.plan_closets
      if (action.type === 'removeCloset')
        area.plan_closets = list.filter((c) => c.id !== action.id)
      else {
        const closet = { ...action.closet, id: action.closet.id ?? newId() }
        const boundary = resolveWalls(
          nodes,
          planWalls(plan).filter((w) => w.areaId === area.id),
        )
        closet.opening ??= fitClosetOpening(closet, boundary)
        if (!closet.opening)
          throw new Error('Leave an exposed side for the closet doorway.')
        if (action.closet.id)
          Object.assign(required(list.find((c) => c.id === closet.id)), closet)
        else list.push(closet)
      }
      touched.add(area.id)
      break
    }
    case 'draw': {
      // The editor already snaps each point. Reuse coincident corners only,
      // or a nearby off-axis corner could tilt a previewed right angle.
      const at = (x: number, y: number) =>
        findNodeNear(nodes, x, y, 0.012)?.id ?? addNode({ x, y })
      addWall(at(action.x1, action.y1), at(action.x2, action.y2))
      break
    }
    case 'deleteWall': {
      const w = required(plan.walls.find((w) => w.id === action.wallId))
      if (
        w.area_id &&
        areas.find((a) => a.id === w.area_id)?.plan_closets.length
      )
        throw new Error('Remove the closets before opening this room outline.')
      removeWalls(new Set([w.id]))
      break
    }
    case 'deleteDoor':
      plan.openings = plan.openings.filter((o) => o.id !== action.id)
      break
    case 'door':
      plan.openings.push({
        id: newId(),
        wall_id: action.wallId,
        kind: action.kind,
        offset_ft: roundFeet(action.offsetFt),
        width_ft: roundFeet(action.widthFt),
      })
      break
    case 'moveDoor': {
      const o = required(plan.openings.find((o) => o.id === action.id))
      o.wall_id = action.wallId
      o.offset_ft = roundFeet(action.offsetFt)
      break
    }
    case 'clear':
      plan.nodes = []
      plan.walls = []
      plan.openings = []
      for (const a of areas) a.plan_closets = []
      break
    case 'redraw': {
      const replaced = new Set(
        plan.walls.filter((w) => w.area_id).map((w) => w.id),
      )
      // Leave room for any freehand work drawn after clearing the map.
      const rectangular = new Set(areas.filter(a => roomDimensions(a.geometry)).map(a => a.id))
      const handDrawn = new Set(plan.walls.filter(w => !w.area_id || !rectangular.has(w.area_id))
        .flatMap(w => [w.start_node_id, w.end_node_id]))
      let x = handDrawn.size ? Math.max(...nodes.filter(n => handDrawn.has(n.id)).map(n => n.x)) + 3 : 0
      for (const area of areas) {
        const dims = roomDimensions(area.geometry)
        if (!dims) continue
        const ids = firstRoomCorners([], dims).map((p) =>
          addNode({ ...p, x: p.x + x }),
        )
        ids.forEach((id, i) => addWall(id, ids[(i + 1) % 4], area.id))
        area.plan_closets = []
        touched.add(area.id)
        x += dims.lengthFt + 3
      }
      if (!touched.size)
        throw new Error('No rectangular measurements to redraw.')
      removeWalls(
        new Set(
          plan.walls
            .filter(
              (w) => w.area_id && touched.has(w.area_id) && replaced.has(w.id),
            )
            .map((w) => w.id),
        ),
      )
      break
    }
  }
  const walls = planWalls(plan)
  const resolved = resolveWalls(plan.nodes, walls)
  if (action.type === 'door' || action.type === 'moveDoor')
    required(resolved.find((w) => w.id === action.wallId))
  for (const w of resolved) {
    if (
      !moved.has(w.startNodeId) &&
      !moved.has(w.endNodeId) &&
      !(
        (action.type === 'door' || action.type === 'moveDoor') &&
        action.wallId === w.id
      )
    )
      continue
    if (w.lengthFt < 0.09) throw new Error('Keep the corners apart.')
    if (
      plan.openings.some(
        (o) =>
          o.wall_id === w.id &&
          (o.offset_ft < 0 ||
            o.width_ft <= 0 ||
            o.offset_ft + o.width_ft > w.lengthFt + 0.01),
      )
    )
      throw new Error('A door or window would no longer fit on this wall.')
  }
  for (const area of areas.filter((a) => touched.has(a.id))) {
    const loop = outline(plan.nodes, walls, area.id)
    if (loop) Object.assign(area, measureOutline(loop, area.plan_closets))
    else if (area.plan_closets.length)
      throw new Error('Draw the closet inside a closed room.')
  }
  // Join freehand walls after checking openings and lengths. Each measured
  // room keeps its own corners, as it does when attaching or detaching.
  if (action.type === 'move') {
    for (const p of action.moves) {
      if (!p.joinTo) continue
      const from = node(p.id), to = node(p.joinTo)
      const incident = plan.walls.filter(w => w.start_node_id === p.id || w.end_node_id === p.id)
      if (moved.has(to.id) || from.x !== to.x || from.y !== to.y || !incident.length || incident.some(w => w.area_id))
        throw new Error('Choose a free wall end and a matching corner.')
      for (const w of incident) {
        if (w.start_node_id === p.id) w.start_node_id = to.id
        else w.end_node_id = to.id
      }
      plan.nodes = plan.nodes.filter(n => n.id !== p.id)
    }
  }
  return plan
}
