// @vitest-environment node
import { expect, it } from 'vitest'
import {
  applyPlanEdit,
  placementMeasurements,
  type PlanSnapshot,
} from './restoration-plan-edits'
import { measureOutline } from './restoration-plan-geometry'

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
