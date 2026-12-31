// @vitest-environment node
import { resolveWalls } from './restoration-walls'
import { expect, it } from 'vitest'
import {
  cornerAngle,
  drawnRooms,
  drawPoint,
  squareEnd,
} from './restoration-drawn-room'
import {
  applyPlanEdit,
  planWalls,
  type PlanSnapshot,
} from './restoration-plan-edits'
import { outline, roomAt } from './restoration-plan-geometry'
import { measuredRooms } from './restoration-map-quantity'

function blank(): PlanSnapshot {
  return {
    nodes: [],
    walls: [],
    areas: [],
    openings: [],
    version: '',
    canUndo: false,
  }
}
function draw(plan: PlanSnapshot, ...points: number[][]) {
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1],
      [x2, y2] = points[i]
    plan = applyPlanEdit(plan, { type: 'draw', x1, y1, x2, y2 })!
  }
  return plan
}
const choices = (plan: PlanSnapshot) => drawnRooms(plan.nodes, planWalls(plan))

it('squares a new drawing on either axis and keeps short returns', () => {
  const start = { x: -2.13, y: 5.71 }
  expect(squareEnd([], start, { x: 3.87, y: 4.9 })).toEqual({
    x: 3.87,
    y: 5.71,
  })
  expect(squareEnd([], start, { x: -3.22, y: -0.29 })).toEqual({
    x: -2.13,
    y: -0.29,
  })
  const p = draw(blank(), [0, 0], [7, 0])
  const walls = resolveWalls(p.nodes, planWalls(p))
  expect(drawPoint(p.nodes, walls, 6.5, 0.15, 0.7)).toEqual({ x: 7, y: 0 })
  expect(drawPoint(p.nodes, walls, 6.25, 0, 0.7)).toEqual({ x: 6.25, y: 0 })
  // Zooming out widens the wall hit area, but must preserve a nine-inch return.
  expect(drawPoint(p.nodes, walls, 6.25, 0, 1.2)).toEqual({ x: 6.25, y: 0 })
  expect(squareEnd(walls, { x: 7, y: 0 }, { x: 7.15, y: 0.75 }, 0.7)).toEqual({
    x: 7,
    y: 0.75,
  })
})

it('keeps square previews square when saved beside a slightly offset endpoint', () => {
  const p = draw(blank(), [5, 0.25], [7, 0.25])
  const end = squareEnd(
    resolveWalls(p.nodes, planWalls(p)),
    { x: 0, y: 0 },
    { x: 5, y: 0.31 },
  )
  const next = draw(p, [0, 0], [end.x, end.y])
  expect(next.nodes.at(-1)).toMatchObject({ x: 5, y: 0 })
})

it('closes against a rotated wall despite sideways finger movement on every stroke', () => {
  for (let i = 0; i < 360; i += 5) {
    const angle = (i * Math.PI) / 180
    const pt = (x: number, y: number) => ({
      x: x * Math.cos(angle) - y * Math.sin(angle),
      y: x * Math.sin(angle) + y * Math.cos(angle),
    })
    const far = pt(17, 0)
    let plan = draw(blank(), [0, 0], [far.x, far.y])
    const walls = () => resolveWalls(plan.nodes, planWalls(plan))
    const down = pt(3, -0.2)
    let start = drawPoint(plan.nodes, walls(), down.x, down.y, 0.7)
    for (const finger of [pt(4, -4), pt(11, -5), pt(12, 0.3)]) {
      const end = squareEnd(walls(), start, finger, 0.7)
      plan = draw(plan, [start.x, start.y], [end.x, end.y])
      start = end
    }
    expect(choices(plan)).toHaveLength(1)
    expect(Math.abs(choices(plan)[0].floor_sqft - 32)).toBeLessThan(0.3)
    expect(Math.abs(cornerAngle(walls(), plan.nodes[3])! - 90)).toBeLessThan(
      0.2,
    )
  }
})

it('shows the angle between two walls without guessing at a junction', () => {
  const plan = draw(blank(), [0, 0], [1, 0], [2, 1])
  expect(
    cornerAngle(resolveWalls(plan.nodes, planWalls(plan)), plan.nodes[1]),
  ).toBe(135)
  const tee = draw(plan, [1, 0], [1, 4])
  expect(
    cornerAngle(resolveWalls(tee.nodes, planWalls(tee)), tee.nodes[1]),
  ).toBeNull()
})
it('can finish the last room even when all four neighbors own the shared walls', () => {
  let plan = blank()
  for (const [x, y] of [
    [0, -4],
    [4, 0],
    [0, 4],
    [-4, 0],
  ]) {
    const next = draw(
      plan,
      [x, y],
      [x + 4, y],
      [x + 4, y + 4],
      [x, y + 4],
      [x, y],
    )
    const neighbor = choices(next).findIndex((r) =>
      r.edges.every((e) => !e.wall.areaId),
    )
    plan = finish(next, x + ',' + y, neighbor)
  }
  expect(plan.walls.every((w) => w.area_id)).toBe(true)
  expect(choices(plan)).toHaveLength(1)
  const result = finish(plan, 'center')
  expect(result.areas.at(-1)).toMatchObject({
    floor_sqft: 16,
    plan_perimeter_ft: 16,
  })
  expect(choices(result)).toHaveLength(0)
})
function finish(plan: PlanSnapshot, areaId = 'bed', index = 0) {
  return applyPlanEdit(plan, {
    type: 'finishRoom',
    areaId,
    outlineKey: choices(plan)[index].key,
    newRoom: { name: areaId, ceilingFt: 8 },
  })!
}
it('recognizes an irregular enclosure, ignores loose ends and only promotes on request', () => {
  const open = draw(
    blank(),
    [0, 0],
    [6, 0],
    [6, 5],
    [4.5, 5],
    [4.5, 8],
    [1, 8],
    [0, 7],
  )
  expect(choices(open)).toHaveLength(0)
  const loop = draw(draw(open, [0, 7], [0, 0]), [0, 0], [-3, 1])
  expect(loop.areas).toHaveLength(0)
  expect(choices(loop)).toHaveLength(1)
  const next = finish(loop)
  expect(outline(next.nodes, planWalls(next), 'bed')).toHaveLength(7)
  expect(next.walls.filter((w) => !w.area_id)).toHaveLength(1)
  expect(choices(next)).toHaveLength(0)
  expect(next.areas[0].floor_sqft).toBe(43)
  expect(roomAt(next.nodes, planWalls(next), { x: 3, y: 3 })).toBe('bed')
  expect(
    measuredRooms([{ ...next.areas[0], name: 'Bed' }], 'SF')[0].quantity,
  ).toBe(43)
})
it('links around three bedroom walls without changing the bedroom, openings or affected values', () => {
  const bed = finish(
    draw(
      blank(),
      [4, 0],
      [4.75, 0],
      [15, 3.5],
      [15, 13.5],
      [0, 13.5],
      [0, 10.5],
      [4, 10.5],
      [4, 0],
    ),
  )
  bed.areas.push({
    id: 'bath',
    geometry: { length_ft: 3, width_ft: 4 },
    floor_sqft: 12,
    plan_perimeter_ft: 14,
    plan_closets: [],
  })
  Object.assign(bed.areas[1], { affected_sqft: 7 })
  const plan = draw(bed, [4, 0], [-4, 0], [-5, 6], [-5, 13.5], [0, 13.5])
  expect(choices(plan)).toHaveLength(1)
  plan.openings.push({
    id: 'door',
    wall_id: plan.walls.at(-1)!.id,
    kind: 'doorway',
    offset_ft: 1,
    width_ft: 2,
  })
  const action = {
    type: 'finishRoom' as const,
    areaId: 'bath',
    outlineKey: choices(plan)[0].key,
  }
  const next = applyPlanEdit(plan, action)!
  expect(next.walls.filter((w) => w.area_id === 'bed')).toEqual(bed.walls)
  expect(next.openings).toEqual(plan.openings)
  expect(next.areas).toHaveLength(2)
  expect(next.areas[1]).toMatchObject({ affected_sqft: 7, floor_sqft: 106.5 })
  expect(next.areas[0]).toEqual(bed.areas[0])
  expect(choices(next)).toHaveLength(0)
  expect(() => applyPlanEdit(plan, { ...action, areaId: 'bed' })).toThrow()
  expect(() => applyPlanEdit(plan, { ...action, outlineKey: 'bad' })).toThrow()
})
it('uses a partial existing wall, offers adjacent faces separately and excludes occupied space', () => {
  const bed = finish(draw(blank(), [0, 0], [12, 0], [12, 10], [0, 10], [0, 0]))
  const plan = draw(bed, [2, 0], [2, -4], [10, -4], [10, 0])
  expect(choices(plan).map((c) => c.floor_sqft)).toEqual([32])
  const divided = draw(plan, [6, 0], [6, -4])
  expect(choices(divided).map((c) => c.floor_sqft)).toEqual([16, 16])
  const one = finish(divided, 'one')
  const two = finish(one, 'two')
  expect(choices(two)).toHaveLength(0)
  expect(two.areas.map((a) => a.floor_sqft)).toEqual([120, 16, 16])
  expect(
    choices(draw(bed, [3, 3], [6, 3], [6, 5], [3, 5], [3, 3])),
  ).toHaveLength(0)
  expect(choices(draw(bed, [2, 0], [4, 4], [8, 0]))).toHaveLength(0)
})

it('handles alternating sharp angles, either winding and shuffled wall order', () => {
  for (let sides = 4; sides <= 40; sides += 2) {
    const vertices = Array.from({ length: sides }, (_, i) => {
      const angle = (2 * Math.PI * i) / sides + 0.37
      const radius = i % 2 ? 3 : 11
      return [
        Math.round(100 * radius * Math.cos(angle)) / 100,
        Math.round(100 * radius * Math.sin(angle)) / 100,
      ]
    })
    const plan = draw(blank(), ...vertices, vertices[0])
    const original = choices(plan)
    expect(original).toHaveLength(1)
    const reversed = draw(blank(), ...vertices.reverse(), vertices[0])
    reversed.walls.sort((a, b) => a.id.localeCompare(b.id))
    const [other] = choices(reversed)
    expect(other.key).toBe(original[0].key)
    expect(other.floor_sqft).toBe(original[0].floor_sqft)
    expect(finish(reversed).areas[0].floor_sqft).toBe(other.floor_sqft)
  }
})

it('rejects crossed outlines, partial walls and overlapping layouts', () => {
  expect(
    choices(draw(blank(), [0, 0], [8, 8], [0, 8], [5, 0], [0, 0])),
  ).toEqual([])
  const box = draw(blank(), [0, 0], [10, 0], [10, 8], [0, 8], [0, 0])
  const half = structuredClone(box)
  half.walls[0].is_partial_height = true
  expect(choices(half)).toEqual([])
  expect(choices(draw(box, [3, -2], [3, 12]))).toEqual([])
  const bed = finish(box)
  expect(
    choices(draw(bed, [-1, -1], [12, -1], [12, 10], [-1, 10], [-1, -1])),
  ).toEqual([])
  expect(choices(draw(bed, [-2, 3], [4, 3], [4, 9], [-2, 9], [-2, 3]))).toEqual(
    [],
  )
})

it('splits a freestanding wall around a room without losing either tail or a door', () => {
  const plan = draw(
    draw(blank(), [-3, 0], [12, 0]),
    [0, 0],
    [0, 6],
    [8, 6],
    [8, 0],
  )
  plan.openings.push({
    id: 'door',
    wall_id: plan.walls[0].id,
    offset_ft: 4,
    width_ft: 3,
    kind: 'doorway',
  })
  const room = finish(plan)
  expect(room.walls.filter((w) => !w.area_id)).toHaveLength(2)
  expect(room.areas[0].floor_sqft).toBe(48)
  expect(room.openings[0].offset_ft).toBe(1)
  expect(
    room.walls.find((w) => w.id === room.openings[0].wall_id)?.area_id,
  ).toBe('bed')
  plan.openings[0].offset_ft = 2
  expect(() => finish(plan)).toThrow(/door/)
})

it('recognizes both sides of a long dividing wall with a shared corner and inward partition', () => {
  const shape = draw(
    draw(
      draw(blank(), [0, 0], [10, 0], [10, 10], [0, 10], [0, 0]),
      [0, 4],
      [10, 4],
    ),
    [0, 0],
    [2, 2],
  )
  expect(
    choices(shape)
      .map((c) => c.floor_sqft)
      .sort(),
  ).toEqual([40, 60])
  const first = finish(shape)
  const second = finish(first, 'bath')
  expect(choices(second)).toHaveLength(0)
  expect(second.areas.reduce((sum, a) => sum + a.floor_sqft!, 0)).toBe(100)
})

it('snaps new outlines on rotated bedroom walls without cutting through openings', () => {
  for (let i = 0; i < 72; i++) {
    const t = (i * Math.PI) / 36
    const pt = (a: number, b: number) => [
      Math.round((a * Math.cos(t) - b * Math.sin(t)) * 100) / 100,
      Math.round((a * Math.sin(t) + b * Math.cos(t)) * 100) / 100,
    ]
    const base = finish(
      draw(blank(), pt(0, 0), pt(14, 0), pt(14, 10), pt(0, 10), pt(0, 0)),
    )
    const edge = base.walls[0]
    const at = (n: number) => {
      const [x, y] = pt(n, -0.1)
      const p = drawPoint(
        base.nodes,
        resolveWalls(base.nodes, planWalls(base)),
        x,
        y,
      )
      return [p.x, p.y]
    }
    const plan = draw(base, at(2), pt(2, -4), pt(10, -4), at(10))
    expect(choices(plan), 'angle ' + i * 5).toHaveLength(1)
    expect(Math.abs(choices(plan)[0].floor_sqft - 32)).toBeLessThan(0.2)
    expect(finish(plan, 'bath').areas[0]).toEqual(base.areas[0])
    plan.openings.push({
      id: 'window',
      wall_id: edge.id,
      kind: 'window',
      offset_ft: 1,
      width_ft: 2,
    })
    expect(() => finish(plan, 'bath')).toThrow(/door|window/)
  }
})

it('previews the same endpoint the server will use when projecting near a corner', () => {
  const base = draw(blank(), [0, 0], [10, 0])
  const walls = resolveWalls(base.nodes, planWalls(base))
  expect(drawPoint(base.nodes, walls, 0.3, 0.3)).toEqual({ x: 0, y: 0 })
  expect(drawPoint(base.nodes, walls, 0.75, 0.3)).toEqual({ x: 0.75, y: 0 })
})
