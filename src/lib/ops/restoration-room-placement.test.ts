import { describe, expect, it } from 'vitest'
import {
  buildRoomPlacement,
  editableRoomDimensions,
  firstRoomCorners,
  resizeRoomOutline,
} from './restoration-room-placement'
import { rectangleWalls } from './restoration-walls'

function room(id: string, x: number, y: number, length: number, width: number) {
  const rectangle = rectangleWalls(
    x,
    y,
    length,
    width,
    (index) => `${id}-node-${index}`,
  )
  return {
    nodes: rectangle.nodes,
    walls: rectangle.walls.map((wall, index) => ({
      ...wall,
      id: `${id}-wall-${index}`,
      areaId: id,
    })),
  }
}

const bedroom = room('bedroom', 0, 0, 15, 12)
const bathroom = room('bathroom', 18, 0, 6, 4)
const request = {
  areaId: 'bathroom',
  wallId: 'bedroom-wall-0',
  offsetFt: 7,
  rotate: false,
}

describe('snapping an affected area to a wall', () => {
  it('draws a saved room again after Clear, including when the dimensions stayed the same', () => {
    const saved = { length_ft: 15, width_ft: 12 }
    expect(resizeRoomOutline([], [], 'bedroom', saved, {lengthFt: 15, widthFt: 12}))
      .toEqual(firstRoomCorners([], {lengthFt: 15, widthFt: 12}))
    expect(resizeRoomOutline(bedroom.nodes, bedroom.walls, 'bathroom', saved, {lengthFt: 7, widthFt: 5}))
      .toEqual(firstRoomCorners(bedroom.nodes, {lengthFt: 7, widthFt: 5}))
  })

  it('moves only the existing bathroom corners to the outside of the tapped wall', () => {
    const nodes = [...bedroom.nodes, ...bathroom.nodes]
    const walls = [...bedroom.walls, ...bathroom.walls]
    const placement = buildRoomPlacement(
      nodes,
      walls,
      { length_ft: 9, width_ft: 9 },
      request,
    )
    expect(placement.wallIds).toEqual(bathroom.walls.map((wall) => wall.id))
    expect(placement.corners.map((corner) => corner.id).sort()).toEqual(
      bathroom.nodes.map((node) => node.id),
    )
    expect(placement.corners.map(({ x, y }) => [x, y]).sort()).toEqual([
      [5, -6],
      [5, 0],
      [9, -6],
      [9, 0],
    ])
    expect(nodes).toEqual([...bedroom.nodes, ...bathroom.nodes])
  })

  it('previews a legacy area using entered map dimensions and keeps it on the wall at an endpoint', () => {
    const placement = buildRoomPlacement(bedroom.nodes, bedroom.walls, null, {
      ...request,
      offsetFt: 0,
      lengthFt: 6,
      widthFt: 4,
    })
    expect(placement.wallIds).toEqual([])
    expect(placement.corners.map(({ id, x, y }) => [id, x, y])).toEqual([
      [null, 6, 0],
      [null, 0, 0],
      [null, 0, -4],
      [null, 6, -4],
    ])
  })

  it('allows the shorter edge to face the shared wall when the longer edge does not fit', () => {
    const input = { ...request, lengthFt: 16, widthFt: 4 }
    expect(() =>
      buildRoomPlacement(bedroom.nodes, bedroom.walls, null, input),
    ).toThrow('longer')
    const placement = buildRoomPlacement(bedroom.nodes, bedroom.walls, null, {
      ...input,
      rotate: true,
    })
    expect(Math.max(...placement.corners.map((corner) => corner.y))).toBe(0)
    expect(Math.min(...placement.corners.map((corner) => corner.y))).toBe(-16)
  })

  it('keeps other rooms and walls out of the proposed bathroom outline', () => {
    const obstruction = room('hall', 3, -3, 8, 3)
    const nodes = [...bedroom.nodes, ...obstruction.nodes]
    const walls = [...bedroom.walls, ...obstruction.walls]
    expect(() =>
      buildRoomPlacement(nodes, walls, { length_ft: 4, width_ft: 5 }, request),
    ).toThrow('in the way')
    expect(
      buildRoomPlacement(
        nodes,
        walls,
        { length_ft: 4, width_ft: 5 },
        {
          ...request,
          offsetFt: 15,
        },
      ).corners.some((corner) => corner.x === 15),
    ).toBe(true)
  })

  it('keeps a corner shared with a different room from moving', () => {
    expect(() =>
      buildRoomPlacement(
        [...bedroom.nodes, ...bathroom.nodes],
        [
          ...bedroom.walls,
          ...bathroom.walls,
          {
            id: 'hand-drawn-wall',
            startNodeId: bathroom.nodes[0].id,
            endNodeId: bedroom.nodes[0].id,
          },
        ],
        null,
        request,
      ),
    ).toThrow('shares corners')
  })
})

describe('editing room dimensions', () => {
  it('creates an outline for the first room with no wall selection', () => {
    expect(
      firstRoomCorners([], { lengthFt: 10, widthFt: 12 }).map(({ x, y }) => [
        x,
        y,
      ]),
    ).toEqual([
      [0, 0],
      [10, 0],
      [10, 12],
      [0, 12],
    ])
  })

  it('resizes an attached rectangle without moving its shared wall', () => {
    const attached = room('bathroom', 3, -4, 6, 4)
    const nodes = [...bedroom.nodes, ...attached.nodes]
    const walls = [...bedroom.walls, ...attached.walls]
    const geometry = { length_ft: 6, width_ft: 4 }
    expect(
      editableRoomDimensions(nodes, walls, 'bathroom', geometry).dimensions,
    ).toMatchObject({ lengthFt: 6, widthFt: 4 })
    const result = resizeRoomOutline(nodes, walls, 'bathroom', geometry, {
      lengthFt: 7,
      widthFt: 5,
    })
    expect(result?.map((corner) => corner.id).sort()).toEqual(
      attached.nodes.map((node) => node.id),
    )
    expect(result?.filter((point) => point.y === 0)).toHaveLength(2)
    expect(result?.filter((point) => point.y === -5)).toHaveLength(2)
    expect(() =>
      resizeRoomOutline(nodes, walls, 'bathroom', geometry, {
        lengthFt: 16,
        widthFt: 5,
      }),
    ).toThrow('shared wall')
  })

  it('keeps smaller adjoining rooms connected when changing the larger room', () => {
    const adjoining = room('bathroom', 3, -4, 6, 4)
    const result = resizeRoomOutline(
      [...bedroom.nodes, ...adjoining.nodes],
      [...bedroom.walls, ...adjoining.walls],
      'bedroom',
      { length_ft: 15, width_ft: 12 },
      { lengthFt: 16, widthFt: 13 },
    )
    const seam = result?.filter((corner) => corner.y === 0) ?? []
    expect(Math.min(...seam.map((corner) => corner.x))).toBeLessThanOrEqual(3)
    expect(Math.max(...seam.map((corner) => corner.x))).toBeGreaterThanOrEqual(
      9,
    )
    expect(Math.max(...(result ?? []).map((corner) => corner.y))).toBe(13)
  })
})
