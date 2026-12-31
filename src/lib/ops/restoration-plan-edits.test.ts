// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  applyPlanEdit,
  planAction,
  placementMeasurements,
  type PlanSnapshot,
} from './restoration-plan-edits'
import {
  measureOutline,
  closetWalls,
  cutWallAtClosetDoors,
  fitClosetOpening,
  centeredOpening,
  slideClosetWall,
  closetCorners,
} from './restoration-plan-geometry'

function bedroom(): PlanSnapshot {
  const nodes = [
    [0, 0],
    [15, 0],
    [15, 13.5],
    [0, 13.5],
  ].map(([x, y], i) => ({ id: String(i), x, y }))
  return {
    version: 'initial',
    canUndo: false,
    nodes,
    walls: nodes.map((n, i) => ({
      id: 'wall' + i,
      start_node_id: n.id,
      end_node_id: nodes[(i + 1) % 4].id,
      area_id: 'bed',
      is_partial_height: false,
    })),
    areas: [
      {
        id: 'bed',
        geometry: { length_ft: 15, width_ft: 13.5 },
        floor_sqft: 202.5,
        plan_perimeter_ft: 57,
        plan_closets: [],
      },
    ],
    openings: [
      {
        id: 'door',
        wall_id: 'wall0',
        kind: 'doorway',
        offset_ft: 10,
        width_ft: 3,
      },
    ],
  }
}

it('keeps measurements after clearing and redraws beside new hand-drawn walls', () => {
  const original = bedroom()
  const empty = applyPlanEdit(original, { type: 'clear' })!
  expect(empty.areas).toEqual(original.areas)
  expect(empty.walls).toHaveLength(0)
  const sketch = applyPlanEdit(empty, { type: 'draw', x1: 0, y1: 0, x2: 10, y2: 0 })!
  const drawn = applyPlanEdit(sketch, { type: 'redraw' })!
  expect(drawn.walls).toHaveLength(5)
  expect(drawn.walls[0]).toEqual(sketch.walls[0])
  expect(drawn.nodes.slice(2).every(n => n.x >= 13)).toBe(true)
  expect(drawn.areas).toEqual(original.areas)
})

it('moves the door to the correct segment, measures the angled floor and preserves manually entered values', () => {
  const initial = bedroom()
  const manual = {
    affected_sqft: 100,
    wall_linear_ft: 8,
    affected_wall_ceiling_sqft: 3,
    insets_offsets: 1,
    ceiling_height_ft: 8,
  }
  Object.assign(initial.areas[0], manual)
  const split = applyPlanEdit(initial, {
    type: 'pivot',
    wallId: 'wall0',
    offsetFt: 7.5,
  })!
  expect(split.openings[0]).toMatchObject({
    wall_id: split.walls[4].id,
    offset_ft: 2.5,
  })
  const angled = applyPlanEdit(split, {
    type: 'move',
    moves: [{ id: split.nodes[4].id, x: 7.5, y: 2 }],
  })!
  expect(angled.areas[0]).toMatchObject({
    ...manual,
    floor_sqft: 187.5,
    plan_perimeter_ft: 57.52,
  })
  expect(initial.nodes).toHaveLength(4)
  expect(() =>
    applyPlanEdit(initial, { type: 'pivot', wallId: 'wall0', offsetFt: 11 }),
  ).toThrow(/door/)
  expect(() =>
    applyPlanEdit(initial, { type: 'move', moves: [{ id: '1', x: 11, y: 0 }] }),
  ).toThrow(/fit/)
  expect(() =>
    applyPlanEdit(initial, { type: 'move', moves: [{ id: '3', x: 16, y: 5 }] }),
  ).toThrow(/cross/)
})

it('detaches only the chosen outline, splitting shared nodes and taking its closet and door along', () => {
  const original = bedroom()
  original.nodes.push({ id: 'other', x: 22, y: 0 })
  original.walls.push({
    ...original.walls[0],
    id: 'fixed',
    area_id: 'other',
    start_node_id: '1',
    end_node_id: 'other',
  })
  const drawn = applyPlanEdit(original, {
    type: 'closet',
    areaId: 'bed',
    closet: { x: 1, y: 1, width: 4, depth: 2, angle: 0 },
  })!
  expect(drawn.areas[0].floor_sqft).toBe(202.5)
  const detached = applyPlanEdit(drawn, { type: 'detach', areaId: 'bed' })!
  expect(detached.nodes[1]).toEqual(original.nodes[1])
  expect(detached.walls[0].end_node_id).not.toBe('1')
  expect(detached.walls[4]).toEqual(original.walls[4])
  expect(detached.areas[0].plan_closets[0].x).toBe(26)
  expect(detached.openings).toEqual(original.openings)
  expect(detached.areas[0].floor_sqft).toBe(202.5)
  const rotated = placementMeasurements(
    drawn,
    'bed',
    original.nodes.slice(0, 4).map(({ id, x, y }) => ({ id, x: 20 - y, y: x })),
    false,
  )
  expect(rotated.plan_closets[0]).toMatchObject({
    x: 19,
    y: 1,
    angle: Math.PI / 2,
  })
})

it('rejects a closet crossing a concave notch even when all four corners fit', () => {
  const shape = [
    [0, 0],
    [3, 0],
    [3, 4],
    [5, 4],
    [5, 0],
    [9, 0],
    [9, 9],
    [0, 9],
  ].map(([x, y]) => ({ x, y }))
  const closet = { id: 'c', x: 2, y: 1, width: 5, depth: 2, angle: 0 }
  expect(() => measureOutline(shape, [closet])).toThrow(/closet/)
  expect(measureOutline(shape, [{ ...closet, y: 4 }]).floor_sqft).toBe(73)
})

it('retains a closed room and totals past thirteen corners', () => {
  let plan = bedroom()
  for (let i = 0; i < 11; i++)
    plan = applyPlanEdit(plan, {
      type: 'pivot',
      wallId: 'wall2',
      offsetFt: 14 - i,
    })!
  expect(plan.nodes).toHaveLength(15)
  const changed = applyPlanEdit(plan, {
    type: 'move',
    moves: [{ id: plan.nodes[7].id, x: 4, y: 14.5 }],
  })!
  expect(changed.areas[0].floor_sqft).toBe(203.5)
})

const leftWall = [
  { start: { x: 0, y: 13.5 }, end: { x: 0, y: 8 } },
  { start: { x: 0, y: 8 }, end: { x: 0, y: 0 } },
]
const closet = { id: 'closet', x: 0, y: 4.5, width: 2.5, depth: 6.5, angle: 0 }

it('centers the door opposite a shared wall, including when that wall has a pivot', () => {
  const opening = fitClosetOpening(closet, leftWall)
  expect(opening).toEqual({ side: 1, offsetFt: 1.75, widthFt: 3 })
  const { walls, gap, lengthFt } = closetWalls({ ...closet, opening }, leftWall)
  expect(lengthFt).toBe(8.5)
  expect(gap).toEqual({ start: { x: 2.5, y: 6.25 }, end: { x: 2.5, y: 9.25 } })
  expect(walls).toEqual([
    { start: { x: 0, y: 4.5 }, end: { x: 2.5, y: 4.5 } },
    { start: { x: 2.5, y: 4.5 }, end: { x: 2.5, y: 6.25 } },
    { start: { x: 2.5, y: 9.25 }, end: { x: 2.5, y: 11 } },
    { start: { x: 2.5, y: 11 }, end: { x: 0, y: 11 } },
  ])
  expect(closetWalls(closet, leftWall).gap).toBeUndefined()
})

it('keeps a chosen opening on its side through rotation, resize and contact with a room wall', () => {
  const small = { ...closet, width: 1, depth: 2, angle: Math.PI / 2 }
  const opening = fitClosetOpening(small, [])
  expect(opening).toEqual({ side: 1, offsetFt: 0.2, widthFt: 1.6 })
  const moved = fitClosetOpening({ ...closet, opening }, [
    { start: { x: 2.5, y: 0 }, end: { x: 2.5, y: 14 } },
  ])
  expect(moved).toEqual(opening)
  expect(fitClosetOpening({ ...closet, depth: 1, opening }, [])).toEqual({
    side: 1, widthFt: 1, offsetFt: 0,
  })
  expect(centeredOpening({ side: 1, from: 1, to: 6 }, 4, 5)).toEqual({
    side: 1,
    offsetFt: 2,
    widthFt: 4,
  })
})

it('saves a bedroom-side door and cuts both copies of a shared wall across a pivot', () => {
  const initial = bedroom()
  const opening = { side: 3, widthFt: 3, offsetFt: 1.75 }
  const action = { type: 'closet' as const, areaId: 'bed', closet: { ...closet, id: undefined, opening } }
  const plan = applyPlanEdit(initial, action)!
  const saved = plan.areas[0].plan_closets[0]
  expect(saved.opening).toEqual(opening)
  expect(plan.walls).toEqual(initial.walls)
  expect(plan.openings).toEqual(initial.openings)
  expect(plan.areas[0]).toMatchObject({ floor_sqft: 202.5, plan_perimeter_ft: 57 })
  const { gap, lengthFt } = closetWalls(saved, leftWall)
  expect(lengthFt).toBe(11.5)
  expect(gap).toEqual({ start: { x: 0, y: 9.25 }, end: { x: 0, y: 6.25 } })
  const opposite = { start: { x: 0, y: 0 }, end: { x: 0, y: 13.5 } }
  const cut = (wall: typeof opposite) => cutWallAtClosetDoors(wall, [gap!])
  expect(leftWall.flatMap(cut)).toEqual([
    { start: leftWall[0].start, end: gap!.start },
    { start: gap!.end, end: leftWall[1].end },
  ])
  expect(cut(opposite)).toEqual([
    { start: opposite.start, end: gap!.end },
    { start: gap!.start, end: opposite.end },
  ])
  const crossing = { start: { x: -1, y: 7 }, end: { x: 1, y: 7 } }
  expect(cut(crossing)).toEqual([crossing])
  expect(() => applyPlanEdit(initial, { ...action, closet: {
    ...action.closet, opening: { ...opening, offsetFt: 4 },
  } })).toThrow(/fit/)
})

it('cuts multiple shared openings in order along an angled wall', () => {
  const wall = { start: { x: 0, y: 0 }, end: { x: 6, y: 8 } }
  const gaps = [6, 1].map(offsetFt => closetWalls({
    ...closet, y: 0, width: 10, angle: Math.atan2(8, 6),
    opening: { side: 0, offsetFt, widthFt: 2 },
  }, [wall]).gap!)
  const pieces = cutWallAtClosetDoors(wall, gaps)
  expect(pieces).toHaveLength(3)
  for (const [i, [from, to]] of [[0, 1], [3, 6], [8, 10]].entries()) {
    expect(pieces[i].start.x).toBeCloseTo(from * 0.6)
    expect(pieces[i].end.y).toBeCloseTo(to * 0.8)
  }
})

it('subtracts only the new partition within a door spanning a partially shared side', () => {
  const partial = { start: { x: 0, y: 8 }, end: { x: 0, y: 0 } }
  const { gap, lengthFt } = closetWalls({
    ...closet, opening: { side: 3, widthFt: 3, offsetFt: 1 },
  }, [partial])
  expect(gap).toEqual({ start: { x: 0, y: 10 }, end: { x: 0, y: 7 } })
  expect(lengthFt).toBe(12.5)
  expect(cutWallAtClosetDoors(partial, [gap!])).toEqual([{ start: gap!.end, end: partial.end }])
})

it('keeps a custom width and offset through the edit API and rejects invalid sides', () => {
  const initial = bedroom()
  const areaId = crypto.randomUUID()
  initial.areas[0].id = areaId
  initial.walls.forEach((w) => (w.area_id = areaId))
  const opening = { side: 1, widthFt: 4.5, offsetFt: 1 }
  const action = {
    type: 'closet',
    areaId,
    closet: { ...closet, id: undefined, opening },
  }
  const result = applyPlanEdit(initial, planAction.parse(action))!
  expect(result.areas[0].plan_closets[0].opening).toEqual(opening)
  expect(closetWalls(result.areas[0].plan_closets[0], leftWall).lengthFt).toBe(
    7,
  )
  expect(result.walls).toEqual(initial.walls)
  expect(result.areas[0].plan_perimeter_ft).toBe(57)
  expect(result.areas[0].floor_sqft).toBe(202.5)
  expect(
    planAction.safeParse({
      ...action,
      closet: { ...action.closet, opening: { ...opening, side: 4 } },
    }).success,
  ).toBe(false)
})

it('slides each wall in its local axis and leaves both opposite corners fixed', () => {
  const c = { ...closet, areaId: 'bed', angle: Math.PI / 4 }
  const before = closetCorners(c)
  for (const side of [0, 1, 2, 3]) {
    const moved = slideClosetWall(c, side, { x: 1, y: 0 }, [])
    expect(moved.width !== c.width).toBe(side % 2 === 1)
    expect(moved.depth !== c.depth).toBe(side % 2 === 0)
    const after = closetCorners(moved)
    for (const index of [(side + 2) % 4, (side + 3) % 4]) {
      expect(after[index].x).toBeCloseTo(before[index].x)
      expect(after[index].y).toBeCloseTo(before[index].y)
    }
  }
})

it('snaps an edge against a room wall and prevents dragging through the opposite edge', () => {
  const c = { ...closet, areaId: 'bed', x: 0.6 }
  const moved = slideClosetWall(c, 3, { x: -0.5, y: 2 }, leftWall)
  expect(moved.x).toBeCloseTo(0)
  expect(moved.width).toBe(3.1)
  expect(moved.depth).toBe(6.5)
  expect(slideClosetWall(moved, 1, { x: -8, y: 1 }, leftWall).width).toBe(0.5)
})

it('insets only the selected room, keeping shared corners, openings and field measurements', () => {
  const plan = bedroom()
  const manual = {
    affected_sqft: 12,
    wall_linear_ft: 8,
    ceiling_height_ft: 9,
    affected_wall_ceiling_sqft: 25,
    insets_offsets: 2,
  }
  Object.assign(plan.areas[0], manual)
  plan.nodes.push({ id: 'other', x: -7, y: 0 })
  plan.walls.push({
    ...plan.walls[0],
    id: 'otherwall',
    area_id: 'bath',
    end_node_id: 'other',
  })
  const next = applyPlanEdit(plan, {
    type: 'inset',
    areaId: 'bed',
    nodeId: '0',
    widthFt: 5.25,
    depthFt: 4,
  })!
  expect(next.areas[0]).toMatchObject({
    ...manual,
    floor_sqft: 181.5,
    plan_perimeter_ft: 57,
  })
  expect(next.walls).toContainEqual(plan.walls[4])
  expect(next.nodes).toContainEqual(plan.nodes[0])
  expect(next.nodes).toContainEqual(expect.objectContaining({ x: 5.25, y: 4 }))
  expect(next.openings[0]).toMatchObject({ wall_id: 'wall0', offset_ft: 4.75 })
  expect(plan.openings[0].offset_ft).toBe(10)
  expect(next.walls.filter((w) => w.area_id === 'bed')).toHaveLength(6)
})

it('rejects cuts through openings, past a wall, across a closet or into an existing inside corner', () => {
  const plan = bedroom()
  const cut = {
    type: 'inset' as const,
    areaId: 'bed',
    nodeId: '1',
    widthFt: 4,
    depthFt: 3,
  }
  expect(() => applyPlanEdit(plan, cut)).toThrow(/door|window/i)
  expect(() =>
    applyPlanEdit(plan, { ...cut, nodeId: '0', depthFt: 14 }),
  ).toThrow(/depth/i)
  const one = applyPlanEdit(plan, { ...cut, nodeId: '0' })!
  const inside = one.nodes.find((n) => n.x === 4 && n.y === 3)!
  expect(() => applyPlanEdit(one, { ...cut, nodeId: inside.id })).toThrow(
    /outside corner/i,
  )
  plan.areas[0].plan_closets.push({
    id: 'c',
    x: 0,
    y: 0,
    width: 2,
    depth: 2,
    angle: 0,
  })
  expect(() => applyPlanEdit(plan, { ...cut, nodeId: '0' })).toThrow(/closet/i)
})

it('follows the two local wall directions on an angled corner regardless of wall order', () => {
  const plan = bedroom()
  plan.nodes[3].x = 4
  plan.nodes[3].y = 3
  plan.walls.reverse()
  const next = applyPlanEdit(plan, {
    type: 'inset',
    areaId: 'bed',
    nodeId: '0',
    widthFt: 3,
    depthFt: 2.5,
  })!
  expect(next.nodes).toContainEqual(expect.objectContaining({ x: 5, y: 1.5 }))
  expect(next.nodes).not.toContainEqual(plan.nodes[0])
  expect(next.areas[0].floor_sqft).toBe(
    measureOutline(plan.nodes, []).floor_sqft - 4.5,
  )
})

it('cuts every outside corner and can add a second inset without redrawing the first', () => {
  for (const nodeId of ['0', '1', '2', '3']) {
    const plan = bedroom()
    plan.openings = []
    const cut = {
      type: 'inset' as const,
      areaId: 'bed',
      nodeId,
      widthFt: 4,
      depthFt: 3.25,
    }
    const next = applyPlanEdit(plan, cut)!
    expect(next.areas[0].floor_sqft).toBe(189.5)
    expect(next.nodes).toHaveLength(6)
    const twice = applyPlanEdit(next, {
      ...cut,
      nodeId: String((Number(nodeId) + 2) % 4),
    })!
    expect(twice.areas[0].floor_sqft).toBe(176.5)
    expect(twice.nodes).toHaveLength(8)
  }
})

describe('insets through straight wall pivots', () => {
  const cut = {
    type: 'inset' as const,
    areaId: 'bed',
    nodeId: '0',
    widthFt: 4,
    depthFt: 10,
  }
  function split(plan: PlanSnapshot, wallId: string, offsetFt: number) {
    return applyPlanEdit(plan, { type: 'pivot', wallId, offsetFt })!
  }

  it('allows 4 × 10 across the 1.73 ft pivot, keeping the door and affected area', () => {
    const plan = split(bedroom(), 'wall0', 1.73)
    Object.assign(plan.areas[0], { affected_sqft: 12 })
    const next = applyPlanEdit(plan, cut)!
    expect(next.areas[0]).toMatchObject({
      floor_sqft: 162.5,
      plan_perimeter_ft: 57,
      affected_sqft: 12,
    })
    expect(next.nodes).toContainEqual(expect.objectContaining({ x: 4, y: 10 }))
    expect(next.nodes).toHaveLength(6)
    expect(next.walls).toHaveLength(6)
    expect(next.openings[0]).toMatchObject({
      wall_id: plan.walls[4].id,
      offset_ft: 6,
    })
    expect(plan.nodes).toHaveLength(5)
  })

  it('keeps later pivots, adjoining walls and a shared node when cutting across both sides', () => {
    const a = split(bedroom(), 'wall0', 1.73)
    const b = split(a, a.walls[4].id, 5)
    const c = split(b, 'wall3', 9)
    const plan = split(c, 'wall0', 0.6)
    const shared = a.nodes[4]
    const branch = {
      ...a.walls[0],
      area_id: null,
      id: 'branch',
      start_node_id: shared.id,
      end_node_id: 'outside',
    }
    plan.nodes.push({ id: 'outside', x: 1.73, y: -3 })
    plan.walls.push(branch)
    const next = applyPlanEdit(plan, cut)!
    expect(next.nodes).toContainEqual(shared)
    expect(next.walls).toContainEqual(branch)
    expect(next.nodes).toContainEqual(b.nodes[5])
    expect(next.openings).toEqual(plan.openings)
    expect(next.areas[0].floor_sqft).toBe(162.5)
  })

  it('handles a pivot exactly on the cut and preserves the opposite opening offset', () => {
    const plan = split(bedroom(), 'wall0', 4)
    const next = applyPlanEdit(plan, cut)!
    expect(next.nodes).toHaveLength(6)
    expect(next.areas[0].floor_sqft).toBe(162.5)
    const reversed = split(bedroom(), 'wall3', 11)
    reversed.openings.push({
      id: 'window',
      wall_id: 'wall3',
      kind: 'window',
      offset_ft: 1,
      width_ft: 2,
    })
    expect(applyPlanEdit(reversed, cut)!.openings[1].offset_ft).toBe(1)
  })

  it('still stops at real bends and doors on any segment of the cut', () => {
    const plan = split(bedroom(), 'wall0', 1.73)
    const bent = structuredClone(plan)
    bent.nodes[4].y = 0.5
    expect(() => applyPlanEdit(bent, cut)).toThrow(/Width/)
    expect(() => applyPlanEdit(plan, { ...cut, widthFt: 11 })).toThrow(/door/)
    plan.openings.push({
      id: 'w',
      wall_id: 'wall0',
      kind: 'window',
      offset_ft: 0.1,
      width_ft: 1,
    })
    expect(() => applyPlanEdit(plan, cut)).toThrow(/window/)
  })
})

it('snaps a loose end onto a single shared corner and keeps the joint through later edits', () => {
  const p = bedroom()
  const a = applyPlanEdit(p, { type: 'draw', x1: -5, y1: 0, x2: -1, y2: -1 })!
  const loose = a.walls.at(-1)!
  const end = loose.end_node_id
  const join = {
    type: 'move' as const,
    moves: [{ id: end, x: 0, y: 0, joinTo: '0' }],
  }
  const joined = applyPlanEdit(a, join)!
  expect(joined.nodes.some((n) => n.id === end)).toBe(false)
  expect(joined.walls.at(-1)?.end_node_id).toBe('0')
  expect(joined.areas).toEqual(a.areas)
  expect(
    applyPlanEdit(joined, {
      type: 'move',
      moves: [{ id: '0', x: 1, y: 1 }],
    })!.walls.at(-1)?.end_node_id,
  ).toBe('0')
  expect(() =>
    applyPlanEdit(a, {
      type: 'move',
      moves: [{ id: end, x: 0, y: 1, joinTo: '0' }],
    }),
  ).toThrow()
  expect(() =>
    applyPlanEdit(a, {
      type: 'move',
      moves: [{ id: '0', x: -1, y: -1, joinTo: end }],
    }),
  ).toThrow()
  expect(() =>
    applyPlanEdit(a, {
      type: 'move',
      moves: [{ id: end, x: -5, y: 0, joinTo: loose.start_node_id }],
    }),
  ).toThrow()
})

it('changes area when moving both ends of a wall together and protects openings', () => {
  const p = bedroom()
  const shift = (x: number) =>
    applyPlanEdit(p, {
      type: 'move',
      moves: [
        { id: '1', x, y: 0 },
        { id: '2', x, y: 13.5 },
      ],
    })!
  expect(shift(14).areas[0]).toMatchObject({
    floor_sqft: 189,
    plan_perimeter_ft: 55,
  })
  expect(shift(14).openings).toEqual(p.openings)
  expect(() => shift(12)).toThrow(/door/)
})
