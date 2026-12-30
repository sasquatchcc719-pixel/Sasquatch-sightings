import { describe, expect, it } from 'vitest'
import { buildRoomPlacement } from './restoration-room-placement'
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
