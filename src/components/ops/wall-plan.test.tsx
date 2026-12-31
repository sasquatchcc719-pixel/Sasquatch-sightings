// @vitest-environment jsdom
/**
 * A door has to answer to both a tap and a drag, and the difference is not
 * academic: tapping is how a door gets selected, and selecting is how it gets
 * deleted. This is a regression test for a door that could be dragged but never
 * selected — every tap in the middle of it read as a two-foot move.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { WallPlan, type PlanPin } from './wall-plan'

const NODES = [
  { id: 'a', x: 0, y: 0 },
  { id: 'b', x: 20, y: 0 },
]
const WALLS = [{ id: 'w1', startNodeId: 'a', endNodeId: 'b', isPartialHeight: false, label: null }]
const OPENINGS = [
  { id: 'door1', wallId: 'w1', kind: 'doorway' as const, offsetFt: 8, widthFt: 3 },
]

beforeAll(() => {
  // jsdom lays nothing out, so the plan would compute a zero scale and draw
  // nothing at all.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    value: 600,
  })
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400, x: 0, y: 0 }),
  })
  // Not implemented in jsdom, and the door must not care.
  Object.defineProperty(Element.prototype, 'setPointerCapture', {
    configurable: true,
    value: () => {
      throw new Error('no pointer capture here')
    },
  })
  Object.defineProperty(Element.prototype, 'releasePointerCapture', {
    configurable: true,
    value: () => {},
  })
})

/**
 * jsdom has no PointerEvent, and the fallback it substitutes drops clientX --
 * which would make every drag in this file look like a tap and quietly pass.
 * A MouseEvent carries the coordinates and React dispatches it just the same.
 */
function pointer(
  node: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  clientX: number,
  clientY: number,
  pointerType = 'mouse',
  pointerId = 1,
) {
  const event = new MouseEvent(type, { bubbles: true, clientX, clientY })
  Object.defineProperty(event, 'pointerId', { value: pointerId })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  fireEvent(node, event)
}

function renderPlan(handlers: Record<string, unknown> = {}) {
  return render(
    <WallPlan
      nodes={NODES}
      walls={WALLS}
      openings={OPENINGS}
      pins={[]}
      tool="door"
      {...handlers}
    />,
  )
}

describe('tapping a door', () => {
  it('selects it rather than moving it, even where pointer capture fails', () => {
    const onSelectOpening = vi.fn()
    const onMoveOpening = vi.fn()
    renderPlan({ onSelectOpening, onMoveOpening })

    const door = screen.getByLabelText('doorway on wall')
    pointer(door, 'pointerdown', 300, 86)
    pointer(door, 'pointerup', 300, 86)

    expect(onSelectOpening).toHaveBeenCalledWith('door1')
    expect(onMoveOpening).not.toHaveBeenCalled()
  })

  it('survives the pixel or two a finger wobbles', () => {
    const onSelectOpening = vi.fn()
    const onMoveOpening = vi.fn()
    renderPlan({ onSelectOpening, onMoveOpening })

    const door = screen.getByLabelText('doorway on wall')
    pointer(door, 'pointerdown', 300, 86)
    pointer(door, 'pointermove', 302, 87)
    pointer(door, 'pointerup', 302, 87)

    expect(onSelectOpening).toHaveBeenCalledWith('door1')
    expect(onMoveOpening).not.toHaveBeenCalled()
  })
})

describe('dragging a door', () => {
  it('moves it, and does not select it', () => {
    const onSelectOpening = vi.fn()
    const onMoveOpening = vi.fn()
    renderPlan({ onSelectOpening, onMoveOpening })

    const door = screen.getByLabelText('doorway on wall')
    pointer(door, 'pointerdown', 300, 86)
    pointer(door, 'pointermove', 200, 86)
    pointer(door, 'pointerup', 200, 86)

    expect(onMoveOpening).toHaveBeenCalled()
    expect(onSelectOpening).not.toHaveBeenCalled()
  })
})

describe('deleting a selected door', () => {
  it('offers delete on the door itself', () => {
    const onDeleteOpening = vi.fn()
    renderPlan({ selectedOpeningId: 'door1', onDeleteOpening })

    fireEvent.click(screen.getByLabelText('Delete this doorway'))
    expect(onDeleteOpening).toHaveBeenCalledWith('door1')
  })

  it('offers nothing to delete when nothing is selected', () => {
    renderPlan({ onDeleteOpening: vi.fn() })
    expect(screen.queryByLabelText('Delete this doorway')).toBeNull()
  })
})

describe('tapping where a door already is', () => {
  it('does not drop a second door on top of the first', () => {
    const onPlaceDoor = vi.fn()
    const onSelectOpening = vi.fn()
    renderPlan({ onPlaceDoor, onSelectOpening })

    const door = screen.getByLabelText('doorway on wall')
    pointer(door, 'pointerdown', 300, 86)
    pointer(door, 'pointerup', 300, 86)
    fireEvent.click(door, { clientX: 300, clientY: 86 })

    expect(onPlaceDoor).not.toHaveBeenCalled()
    expect(onSelectOpening).toHaveBeenCalledWith('door1')
  })

  it('selects the door already there when the tap lands on the wall', () => {
    const onPlaceDoor = vi.fn()
    const onSelectOpening = vi.fn()
    const { container } = renderPlan({ onPlaceDoor, onSelectOpening })

    // The wall runs along y = 0, and the door covers 8ft to 11ft of it.
    const plan = container.firstElementChild as Element
    fireEvent.click(plan, { clientX: 300, clientY: 86 })

    expect(onPlaceDoor).not.toHaveBeenCalled()
    expect(onSelectOpening).toHaveBeenCalledWith('door1')
  })

  it('still places a door on clear wall', () => {
    const onPlaceDoor = vi.fn()
    const { container } = renderPlan({ onPlaceDoor })

    const plan = container.firstElementChild as Element
    fireEvent.click(plan, { clientX: 120, clientY: 86 })

    expect(onPlaceDoor).toHaveBeenCalled()
  })
})

describe('attaching a room', () => {
  it('treats a wall tap as an attachment target rather than placing a door or pin', () => {
    const onAttachWall = vi.fn()
    const onPlaceDoor = vi.fn()
    const onDropPin = vi.fn()
    renderPlan({ tool: 'attach', onAttachWall, onPlaceDoor, onDropPin })

    const wallLabel = screen.getByRole('button', { name: 'Wall 20 feet' })
    fireEvent.click(wallLabel.parentElement!, { clientX: 300, clientY: 86, detail: 1 })

    expect(onAttachWall).toHaveBeenCalledWith('w1', 10)
    expect(onPlaceDoor).not.toHaveBeenCalled()
    expect(onDropPin).not.toHaveBeenCalled()
  })
})

it('turns a tap into a pivot on the nearest wall without drawing or dropping a pin', () => {
  const onPlanEdit = vi.fn()
  const onDrawWall = vi.fn()
  const { container } = renderPlan({ tool: 'pivot', onPlanEdit, onDrawWall })
  fireEvent.click(container.firstElementChild!, { clientX: 300, clientY: 85 })
  expect(onPlanEdit).toHaveBeenCalledWith({ type: 'pivot', wallId: 'w1', offsetFt: 10 })
  expect(onDrawWall).not.toHaveBeenCalled()
})

it('asks which room owns a pivot on coincident walls', () => {
  const onPlanEdit = vi.fn()
  const { container } = renderPlan({
    tool: 'pivot', onPlanEdit,
    roomNames: { a: 'Bedroom', b: 'Bathroom' },
    walls: [{ ...WALLS[0], areaId: 'a' }, { ...WALLS[0], id: 'w2', areaId: 'b' }],
  })
  fireEvent.click(container.firstElementChild!, { clientX: 300, clientY: 85 })
  expect(onPlanEdit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Bathroom' }))
  expect(onPlanEdit).toHaveBeenCalledWith({ type: 'pivot', wallId: 'w2', offsetFt: 10 })
})

it('previews an automatic opening on an existing closet without saving on touch', () => {
  const onPlanEdit = vi.fn()
  const onClosetDraft = vi.fn()
  const closet = { id: 'c', areaId: 'a', x: 2, y: 0, width: 6.5, depth: 2.5, angle: 0 }
  const { container } = renderPlan({
    tool: 'closet', onPlanEdit, onClosetDraft, closets: [closet],
    walls: [{ ...WALLS[0], areaId: 'a' }],
  })
  const canvas = container.firstElementChild!
  pointer(canvas, 'pointerdown', 180, 112)
  pointer(canvas, 'pointerup', 180, 112)
  expect(onClosetDraft).not.toHaveBeenCalled()
  fireEvent.click(canvas, { clientX: 180, clientY: 112 })
  expect(onClosetDraft).toHaveBeenCalledWith({
    ...closet, opening: { side: 2, widthFt: 3, offsetFt: 1.75 },
  })
  expect(onPlanEdit).not.toHaveBeenCalled()
})

it('moves a closet opening onto a shared wall on touch without saving the draft', () => {
  const onPlanEdit = vi.fn(), onClosetDraft = vi.fn(), onPlanError = vi.fn()
  const closetDraft = { id: 'c', areaId: 'a', x: 2, y: 0, width: 6.5, depth: 2.5, angle: 0,
    opening: { side: 2, widthFt: 3, offsetFt: 1.75 } }
  renderPlan({ tool: 'closet', onPlanEdit, onClosetDraft, onPlanError, closetDraft, adjustCloset: false,
    walls: [{ ...WALLS[0], areaId: 'a' }], openings: [] })
  const canvas = screen.getByLabelText('Floor plan canvas')
  const scale = 600 / 28
  pointer(canvas, 'pointerdown', 9.25 * scale, 4 * scale, 'touch')
  pointer(canvas, 'pointerup', 9.25 * scale, 4 * scale, 'touch')
  expect(onPlanError).not.toHaveBeenCalled()
  expect(onClosetDraft).toHaveBeenCalledWith({ ...closetDraft, opening: {
    side: 0, widthFt: 3, offsetFt: 1.75,
  } })
  expect(onPlanEdit).not.toHaveBeenCalled()
})

describe('off-map equipment', () => {
  const fan = {
    kind: 'equipment' as const,
    label: 'Air mover',
    glyph: 'AM',
    xFt: null,
    yFt: null,
  }
  const pins: PlanPin[] = [
    { ...fan, id: 'first' },
    { ...fan, id: 'second' },
    { ...fan, id: 'assigned', roomName: 'Bedroom' },
    { ...fan, id: 'removed', removed: true },
    { ...fan, id: 'mapped', xFt: 5, yFt: 6 },
    { kind: 'reading', id: 'reading', label: 'Reading', xFt: null, yFt: null },
  ]
  it('puts the most recently unassigned unit on top of its tray stack', () => {
    const onMovePin = vi.fn()
    renderPlan({
      tool: 'move',
      pins: [
        ...pins,
        { ...fan, id: 'returned', movedAt: '2026-12-30T12:30:00Z' },
        { ...fan, id: 'older', movedAt: '2026-12-30T11:30:00Z' },
      ],
      onMovePin,
    })
    const stack = screen.getByRole('button', { name: 'Air mover, 4 left' })
    pointer(stack, 'pointerdown', 560, 75)
    pointer(stack, 'pointermove', 440, 230)
    pointer(stack, 'pointerup', 300, 150)
    expect(onMovePin).toHaveBeenCalledWith('returned', 10, 3)
  })
  it('drags one existing unit at a time and never calls the add tool', () => {
    const onDropPin = vi.fn(),
      onMovePin = vi.fn()
    renderPlan({ tool: 'move', pins, onDropPin, onMovePin })
    const tray = screen.getByRole('group', { name: 'Equipment off map' })
    expect(tray.querySelectorAll('button')).toHaveLength(2)
    const fan = screen.getByRole('button', { name: /Air mover.*2 left/ })
    pointer(fan, 'pointerdown', 640, 75)
    pointer(fan, 'pointermove', 440, 230)
    pointer(fan, 'pointerup', 300, 150)
    expect(onMovePin).toHaveBeenCalledTimes(1)
    expect(onMovePin).toHaveBeenCalledWith('first', 10, 3)
    expect(onDropPin).not.toHaveBeenCalled()
  })
  it.each([
    { name: /Air mover.*2 left/, id: 'first' },
    { name: /^Air mover$/, id: 'mapped' },
  ])('saves the raised touch preview for $id at its visible center', ({ name, id }) => {
    const onMovePin = vi.fn()
    const { container } = renderPlan({ tool: 'move', pins, onMovePin })
    const unit = screen.getByRole('button', { name })
    pointer(unit, 'pointerdown', 560, 75, 'touch')
    pointer(unit, 'pointermove', 300, 204, 'touch')
    const preview = container.querySelector<HTMLElement>('[data-equipment-preview]')!
    expect(preview.style.left).toBe('300px')
    expect(preview.style.top).toBe('150px')
    expect(preview.querySelector('svg')).toBeTruthy()
    expect(onMovePin).not.toHaveBeenCalled()
    pointer(unit, 'pointerup', 300, 204, 'touch')
    expect(onMovePin).toHaveBeenCalledWith(id, 10, 3)
    expect(onMovePin).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-equipment-preview]')).toBeNull()
  })
  it('keeps the pinch midpoint anchored and restores the view with Fit', () => {
    const onMovePin = vi.fn()
    renderPlan({ tool: 'move', pins, onMovePin, fullScreen: true })
    const canvas = screen.getByLabelText('Floor plan canvas')
    const unit = screen.getByRole('button', { name: 'Air mover' })
    const start = parseFloat(unit.style.left)
    pointer(canvas, 'pointerdown', 160, 150, 'touch', 1)
    pointer(canvas, 'pointerdown', 240, 150, 'touch', 2)
    pointer(canvas, 'pointermove', 120, 150, 'touch', 1)
    pointer(canvas, 'pointermove', 280, 150, 'touch', 2)
    pointer(canvas, 'pointerup', 120, 150, 'touch', 1)
    pointer(canvas, 'pointerup', 280, 150, 'touch', 2)
    expect(parseFloat(unit.style.left)).toBeCloseTo(200 + 2 * (start - 200))
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }))
    expect(parseFloat(unit.style.left)).toBeCloseTo(start)
    expect(onMovePin).not.toHaveBeenCalled()
  })
  it('supports tap to position a room-assigned unit and canceling a selection', () => {
    const onMovePin = vi.fn()
    renderPlan({ tool: 'move', pins, onMovePin })
    const fan = screen.getByRole('button', { name: /Air mover.*Bedroom/ })
    fireEvent.click(fan)
    fireEvent.click(fan)
    fireEvent.click(screen.getByLabelText('Floor plan canvas'), {
      clientX: 300,
      clientY: 150,
    })
    expect(onMovePin).not.toHaveBeenCalled()
    fireEvent.click(fan)
    fireEvent.click(screen.getByLabelText('Floor plan canvas'), {
      clientX: 300,
      clientY: 150,
    })
    expect(onMovePin).toHaveBeenCalledWith('assigned', 10, 3)
  })
  it('ignores canceled drags and drops outside the canvas', () => {
    const onMovePin = vi.fn()
    renderPlan({ tool: 'move', pins, onMovePin })
    const fan = screen.getByRole('button', { name: /Air mover.*2 left/ })
    pointer(fan, 'pointerdown', 640, 75)
    pointer(fan, 'pointermove', 210, 210)
    fireEvent.pointerCancel(fan)
    pointer(fan, 'pointerup', 210, 210)
    pointer(fan, 'pointerdown', 640, 75)
    pointer(fan, 'pointerup', -50, 210)
    expect(onMovePin).not.toHaveBeenCalled()
  })
  it('clears the pending unit when switching visits', () => {
    const onMovePin = vi.fn()
    const props = { tool: 'move' as const, pins, onMovePin }
    const { rerender } = renderPlan({ ...props, visitId: 'monday' })
    fireEvent.click(screen.getByRole('button', { name: /Air mover.*2 left/ }))
    expect(screen.getByRole('status')).toBeTruthy()
    rerender(
      <WallPlan
        nodes={NODES}
        walls={WALLS}
        openings={OPENINGS}
        {...props}
        visitId="tuesday"
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
    fireEvent.click(screen.getByLabelText('Floor plan canvas'), {
      clientX: 300,
      clientY: 150,
    })
    expect(onMovePin).not.toHaveBeenCalled()
  })
  it('keeps equipment still and distinguishes panning from reading taps', () => {
    const onDropPin = vi.fn()
    const onPinClick = vi.fn()
    renderPlan({
      tool: 'pin',
      pins: [...pins, { kind: 'reading', id: 'r', label: 'Drywall 1', xFt: 2, yFt: 3, band: 'wet', value: 65 }],
      onMovePin: vi.fn(), onDropPin, onPinClick,
    })
    const canvas = screen.getByLabelText('Floor plan canvas')
    expect(screen.queryByRole('group', { name: 'Equipment off map' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Air mover' })).toBeDisabled()
    pointer(canvas, 'pointerdown', 100, 120, 'touch')
    pointer(canvas, 'pointermove', 150, 120, 'touch')
    pointer(canvas, 'pointerup', 150, 120, 'touch')
    fireEvent.click(canvas, { clientX: 150, clientY: 120 })
    expect(onDropPin).not.toHaveBeenCalled()
    pointer(canvas, 'pointerdown', 100, 120, 'touch')
    pointer(canvas, 'pointerup', 100, 120, 'touch')
    fireEvent.click(canvas, { clientX: 100, clientY: 120 })
    const point = screen.getByRole('button', { name: 'Drywall 1' })
    expect(point).toHaveClass('bg-red-600')
    fireEvent.click(point)
    expect(onPinClick).toHaveBeenCalledTimes(1)
    expect(onDropPin).toHaveBeenCalledTimes(1)
  })
  it('stays out of the way when drawing walls or adding a new pin', () => {
    renderPlan({ tool: 'wall', pins, onMovePin: vi.fn() })
    renderPlan({ tool: 'pin', pins, onMovePin: vi.fn() })
    expect(
      screen.queryByRole('group', { name: 'Equipment off map' }),
    ).toBeNull()
  })
})

describe('inset corner', () => {
  const nodes = [...NODES, { id: 'c', x: 20, y: 12 }, { id: 'd', x: 0, y: 12 }]
  const walls = nodes.map((n, i) => ({
    id: 'w' + i,
    startNodeId: n.id,
    endNodeId: nodes[(i + 1) % 4].id,
    areaId: 'bed',
  }))
  const props = {
    tool: 'inset',
    nodes,
    walls,
    openings: [],
    roomNames: { bed: 'Bedroom' },
  }
  it('shows live wall lengths across a straight pivot while pulling the inset', () => {
    const onPlanEdit = vi.fn()
    renderPlan({
      ...props,
      nodes: [...nodes, { id: 'p', x: 1.73, y: 0 }],
      walls: [
        ...walls.slice(1),
        { ...walls[0], endNodeId: 'p' },
        { ...walls[0], id: 'tail', startNodeId: 'p' },
      ],
      onPlanEdit,
    })
    const handle = screen.getAllByRole('button', { name: /Inset corner of Bedroom/ })
      .find((button) => parseFloat(button.style.left) < 100 && parseFloat(button.style.top) < 100)!
    const labels = () => screen.getAllByLabelText(/^(Inset|Wall) length /)
      .map((el) => el.textContent).sort()
    expect(labels()).toEqual(['12′', '12′', '20′', '20′'])
    pointer(handle, 'pointerdown', 86, 86, 'touch')
    pointer(handle, 'pointermove', 172, 300, 'touch')
    expect(labels()).toEqual(['10′', '12′', '16′', '20′', '2′', '4′'])
    pointer(handle, 'pointermove', 174, 300, 'touch')
    expect(screen.getByLabelText('Inset length 4′ 1″')).toBeTruthy()
    expect(screen.getByLabelText('Wall length 15′ 11″')).toBeTruthy()
    expect(screen.getByText('15′ 11″ of wall left')).toBeTruthy()
    expect(screen.getByText('2′ of wall left')).toBeTruthy()
    pointer(handle, 'pointerup', 174, 300, 'touch')
    fireEvent.change(screen.getByLabelText('Width (ft)'), { target: { value: '4.5' } })
    expect(screen.getByLabelText('Wall length 15′ 6″')).toBeTruthy()
    expect(onPlanEdit).not.toHaveBeenCalled()
  })
  it('previews a drag, allows exact edits and submits one action only on Save', () => {
    const onPlanEdit = vi.fn()
    renderPlan({ ...props, onPlanEdit })
    const handle = screen.getAllByRole('button', {
      name: /Inset corner of Bedroom/,
    })[0]
    pointer(handle, 'pointerdown', 86, 86, 'touch')
    pointer(handle, 'pointermove', 193, 172, 'touch')
    pointer(handle, 'pointerup', 193, 172, 'touch')
    expect(
      (screen.getByLabelText('Width (ft)') as HTMLInputElement).value,
    ).toBe('5')
    expect(
      (screen.getByLabelText('Depth (ft)') as HTMLInputElement).value,
    ).toBe('4')
    expect(screen.getByText(/220 SF/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Width (ft)'), {
      target: { value: '5.25' },
    })
    expect(screen.getByText(/219 SF/)).toBeTruthy()
    expect(onPlanEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save inset' }))
    expect(onPlanEdit).toHaveBeenCalledOnce()
    expect(onPlanEdit).toHaveBeenCalledWith({
      type: 'inset',
      areaId: 'bed',
      nodeId: 'a',
      widthFt: 5.25,
      depthFt: 4,
    })
  })
  it('rejects a cut through a door and lets the user cancel without writing', () => {
    const onPlanEdit = vi.fn(),
      onCancelInset = vi.fn()
    renderPlan({
      ...props,
      onPlanEdit,
      onCancelInset,
      openings: [{ ...OPENINGS[0], wallId: 'w0' }],
    })
    fireEvent.click(
      screen.getAllByRole('button', { name: /Inset corner of Bedroom/ })[0],
    )
    fireEvent.change(screen.getByLabelText('Width (ft)'), {
      target: { value: '9' },
    })
    expect(screen.getByRole('alert').textContent).toMatch(/door/)
    expect(
      (screen.getByRole('button', { name: 'Save inset' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancelInset).toHaveBeenCalledOnce()
    expect(onPlanEdit).not.toHaveBeenCalled()
  })
})

it('keeps the room label on the floor when a deep inset removes the center', () => {
  const nodes = [
    [0, 0],
    [5, 0],
    [5, 10],
    [20, 10],
    [20, 12],
    [0, 12],
  ].map(([x, y], i) => ({ x, y, id: String(i) }))
  const walls = nodes.map((n, i) => ({
    id: String(i),
    areaId: 'bed',
    startNodeId: n.id,
    endNodeId: nodes[(i + 1) % nodes.length].id,
  }))
  renderPlan({
    tool: 'move',
    nodes,
    walls,
    openings: [],
    roomNames: { bed: 'Bedroom' },
  })
  const label = screen.getByText('Bedroom')
  expect(parseFloat(label.style.left)).toBeCloseTo(((4 + 2.5) * 600) / 28)
})

describe('closed outlines', () => {
  it.each(['move', 'resize', 'corner', 'pivot'] as const)('offers an existing angled outline in %s without changing the job', tool => {
    // The bathroom wraps around the bedroom step and shares three walls.
    const nodes = [[0,13.5],[0,10.5],[4,10.5],[4,0],[4.75,0],[15,3.5],[15,13.5],[-4.5,13.5],[-4.5,2.73]]
      .map(([x,y], i) => ({ id: String(i), x, y }))
    const walls = [[0,1],[2,1],[3,2],[3,4],[4,5],[5,6],[6,0],[0,7],[7,8],[3,8]].map(([a,b], i) => ({
      ...WALLS[0], id: String(i), startNodeId: String(a), endNodeId: String(b), areaId: i < 7 ? 'bed' : null,
    }))
    const onPlanEdit = vi.fn()
    const onReviewRoom = vi.fn()
    const plan = { nodes, walls, tool, onPlanEdit, onReviewRoom, openings: [], pins: [], roomNames: { bed: 'Bedroom', bath: 'Bathroom' } }
    const view = render(<WallPlan {...plan} walls={walls.slice(0, -1)} />)
    expect(screen.queryByText('Name or link')).toBeNull()
    view.rerender(<WallPlan {...plan} />)
    expect(screen.getByText('Room detected · 91.15 SF')).toBeTruthy()
    fireEvent.click(screen.getByText('Name or link'))
    expect(onReviewRoom).toHaveBeenCalledOnce()
    view.rerender(<WallPlan {...plan} tool="wall" />)
    expect(screen.getByText('91.15 SF · 41.7 LF')).toBeTruthy()
    fireEvent.click(screen.getByText('Link existing'))
    fireEvent.change(screen.getByLabelText('Off-map room'), { target: { value: 'bath' } })
    expect(onPlanEdit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Link room'))
    expect(onPlanEdit).toHaveBeenCalledWith(expect.objectContaining({ type: 'finishRoom', areaId: 'bath' }))
  })

  const nodes = [...NODES, { id: 'c', x: 20, y: 6 }, { id: 'd', x: 0, y: 6 }]
  const walls = nodes.map((node, i) => ({
    ...WALLS[0],
    id: 'wall' + i,
    startNodeId: node.id,
    endNodeId: nodes[(i + 1) % nodes.length].id,
  }))
  const props = { nodes, walls, tool: 'wall', openings: [], roomNames: { bath: 'Guest bath' } }

  it('can dismiss the notice without losing the option to name the room later', () => {
    const plan = { ...props, pins: [], onPlanEdit: vi.fn(), onReviewRoom: vi.fn() }
    const view = render(<WallPlan {...plan} tool="move" />)
    fireEvent.click(screen.getByLabelText('Dismiss room suggestion'))
    view.rerender(<WallPlan {...plan} tool="resize" />)
    expect(screen.queryByText('Name or link')).toBeNull()
    view.rerender(<WallPlan {...plan} tool="wall" />)
    fireEvent.click(screen.getByText('Use closed outline (1)'))
    expect(screen.getByLabelText('Room name')).toBeTruthy()
    expect(plan.onPlanEdit).not.toHaveBeenCalled()
  })

  it('measures every side, keeps walls without saving a room, and can reopen to link', () => {
    const onPlanEdit = vi.fn()
    renderPlan({ ...props, onPlanEdit })
    expect(screen.getAllByLabelText(/^Wall length /)).toHaveLength(4)
    expect(screen.getByText('120 SF · 52 LF')).toBeTruthy()
    fireEvent.click(screen.getByText('Keep as walls'))
    expect(screen.queryByLabelText('Closed room preview')).toBeNull()
    fireEvent.click(screen.getByText('Use closed outline (1)'))
    fireEvent.click(screen.getByText('Link existing'))
    fireEvent.click(screen.getByText('Link room'))
    expect(onPlanEdit).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Off-map room'), { target: { value: 'bath' } })
    fireEvent.click(screen.getByText('Link room'))
    expect(onPlanEdit).toHaveBeenCalledWith({
      type: 'finishRoom', outlineKey: expect.any(String), areaId: 'bath', newRoom: undefined,
    })
  })

  it('requires a name and positive ceiling before creating a measured room', () => {
    const onPlanEdit = vi.fn()
    renderPlan({ ...props, onPlanEdit })
    fireEvent.click(screen.getByText('Create room'))
    fireEvent.change(screen.getByLabelText('Room name'), { target: { value: ' Bath ' } })
    fireEvent.change(screen.getByLabelText('Ceiling (ft)'), { target: { value: '0' } })
    fireEvent.click(screen.getByText('Create room'))
    expect(onPlanEdit).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Ceiling (ft)'), { target: { value: '9' } })
    fireEvent.click(screen.getByText('Create room'))
    expect(onPlanEdit).toHaveBeenCalledWith({
      type: 'finishRoom', areaId: expect.any(String), outlineKey: expect.any(String),
      newRoom: { name: 'Bath', ceilingFt: 9 },
    })
  })
})

describe('Wall tool angle controls', () => {
  it.each(['90° snap', 'Free angle'])('pans from open space across walls in %s and draws from the moved wall', angle => {
    const onDrawWall = vi.fn()
    renderPlan({ tool: 'wall', onDrawWall, openings: [] })
    const canvas = screen.getByLabelText('Floor plan canvas')
    fireEvent.click(screen.getByRole('button', { name: angle }))
    pointer(canvas, 'pointerdown', 260, 220, 'touch')
    pointer(canvas, 'pointermove', 300, 105, 'touch')
    pointer(canvas, 'pointermove', 300, 170, 'touch')
    expect(screen.queryByLabelText('Wall magnifier')).toBeNull()
    pointer(canvas, 'pointerup', 300, 170, 'touch')
    expect(onDrawWall).not.toHaveBeenCalled()
    pointer(canvas, 'pointerdown', 340, 62.5, 'touch')
    pointer(canvas, 'pointermove', 340, 175, 'touch')
    pointer(canvas, 'pointerup', 340, 175, 'touch')
    expect(onDrawWall).toHaveBeenCalledWith({ x1: 10, y1: 0, x2: 10, y2: 6 })
  })

  it('allows a first wall on an empty plan, but never commits a pinch as a wall', () => {
    const onDrawWall = vi.fn()
    renderPlan({ tool: 'wall', nodes: [], walls: [], openings: [], onDrawWall })
    const canvas = screen.getByLabelText('Floor plan canvas')
    pointer(canvas, 'pointerdown', 150, 150, 'touch', 1)
    pointer(canvas, 'pointermove', 225, 150, 'touch', 1)
    pointer(canvas, 'pointerdown', 290, 150, 'touch', 2)
    pointer(canvas, 'pointermove', 340, 150, 'touch', 2)
    pointer(canvas, 'pointerup', 340, 150, 'touch', 2)
    pointer(canvas, 'pointerup', 225, 150, 'touch', 1)
    expect(onDrawWall).not.toHaveBeenCalled()
    pointer(canvas, 'pointerdown', 150, 150, 'touch')
    pointer(canvas, 'pointermove', 225, 150, 'touch')
    pointer(canvas, 'pointerup', 225, 150, 'touch')
    expect(onDrawWall).toHaveBeenCalledOnce()
  })

  it('locks a wobbly touch drag to 90°, with explicit free drawing available', () => {
    const onDrawWall = vi.fn()
    renderPlan({ tool: 'wall', onDrawWall, openings: [] })
    const canvas = screen.getByLabelText('Floor plan canvas')
    // At 600px with 6ft padding the wall runs from (112.5,112.5) to (487.5,112.5).
    const draw = () => {
      pointer(canvas, 'pointerdown', 300, 112.5, 'touch')
      pointer(canvas, 'pointermove', 323, 225, 'touch')
      pointer(canvas, 'pointerup', 323, 225, 'touch')
    }
    draw()
    expect(onDrawWall).toHaveBeenLastCalledWith({ x1: 10, y1: 0, x2: 10, y2: 6 })
    fireEvent.click(screen.getByRole('button', { name: 'Free angle' }))
    draw()
    expect(onDrawWall).toHaveBeenLastCalledWith({ x1: 10, y1: 0, x2: 11.25, y2: 6 })
    fireEvent.click(screen.getByRole('button', { name: '90° snap' }))
    draw()
    expect(onDrawWall).toHaveBeenLastCalledWith({ x1: 10, y1: 0, x2: 10, y2: 6 })
  })
})

describe('precision wall editing', () => {
  it('magnifies a free drag and highlights the actual snapped endpoint until release', () => {
    const onDrawWall = vi.fn()
    renderPlan({ tool: 'wall', onDrawWall, openings: [] })
    const canvas = screen.getByLabelText('Floor plan canvas')
    fireEvent.click(screen.getByRole('button', { name: 'Free angle' }))
    pointer(canvas, 'pointerdown', 300, 112.5, 'touch')
    for (const y of [300, 180, 150, 95]) {
      pointer(canvas, 'pointermove', 220, y, 'touch')
      const lens = screen.getByLabelText('Wall magnifier')
      expect(parseFloat(lens.style.left)).toBeCloseTo(220)
      expect(parseFloat(lens.style.top)).toBeCloseTo(Math.max(60, y - 110))
    }
    pointer(canvas, 'pointermove', 125, 123, 'touch')
    expect(screen.getByLabelText('Wall magnifier')).toBeTruthy()
    expect(screen.getByLabelText('Snap to corner')).toBeTruthy()
    expect(onDrawWall).not.toHaveBeenCalled()
    pointer(canvas, 'pointerup', 125, 123, 'touch')
    expect(onDrawWall).toHaveBeenCalledWith(
      expect.objectContaining({ x2: 0, y2: 0 }),
    )
    expect(screen.queryByLabelText('Wall magnifier')).toBeNull()
  })

  it('moves only the selected wall perpendicular to its length and supports exact inches', () => {
    const onMoveRoom = vi.fn()
    renderPlan({ tool: 'move', onMoveRoom })
    fireEvent.click(screen.getByLabelText('Floor plan canvas'), {
      clientX: 300,
      clientY: 86,
    })
    const handle = screen.getByLabelText('Drag wall in or out')
    pointer(handle, 'pointerdown', 300, 86, 'touch')
    pointer(handle, 'pointermove', 309, 129, 'touch')
    expect(screen.getByLabelText('Wall magnifier')).toBeTruthy()
    pointer(handle, 'pointerup', 309, 129, 'touch')
    expect(onMoveRoom).toHaveBeenCalledWith([
      { id: 'a', x: 0, y: 2 },
      { id: 'b', x: 20, y: 2 },
    ])
    fireEvent.change(screen.getByLabelText('Wall offset in inches'), {
      target: { value: '6' },
    })
    fireEvent.click(screen.getByLabelText('Move wall up'))
    expect(onMoveRoom).toHaveBeenLastCalledWith([
      { id: 'a', x: 0, y: -0.5 },
      { id: 'b', x: 20, y: -0.5 },
    ])
  })
})

it('keeps a sliding wall parallel, previews a matching corner and cancels without writing', () => {
  const onMoveRoom = vi.fn()
  const onPlanEdit = vi.fn()
  renderPlan({
    tool: 'move',
    nodes: [...NODES, { id: 'c', x: 20, y: 2 }],
    onPlanEdit,
    onMoveRoom,
  })
  fireEvent.click(screen.getByLabelText('Floor plan canvas'), {
    clientX: 300,
    clientY: 86,
  })
  const handle = screen.getByLabelText('Drag wall in or out')
  pointer(handle, 'pointerdown', 300, 86, 'touch')
  pointer(handle, 'pointermove', 325, 124, 'touch')
  expect(screen.getByLabelText('Snap to corner')).toBeTruthy()
  fireEvent.pointerCancel(handle)
  expect(screen.queryByLabelText('Wall magnifier')).toBeNull()
  expect(onPlanEdit).not.toHaveBeenCalled()
  expect(onMoveRoom).not.toHaveBeenCalled()
  pointer(handle, 'pointerdown', 300, 86, 'touch')
  pointer(handle, 'pointermove', 325, 124, 'touch')
  pointer(handle, 'pointerup', 325, 124, 'touch')
  expect(onPlanEdit).toHaveBeenCalledWith({
    type: 'move',
    moves: [
      { id: 'a', x: 0, y: 2 },
      { id: 'b', x: 20, y: 2, joinTo: 'c' },
    ],
  })
})

describe('resizing a room with a sloped side', () => {
  // At 600 px the right wall runs from (514, 86) to (514, 343).
  const nodes = [
    [0, 5],
    [20, 0],
    [20, 12],
    [0, 12],
  ].map(([x, y], i) => ({ id: String(i), x, y }))
  const walls = nodes.map((n, i) => ({
    id: 'w' + i,
    startNodeId: n.id,
    endNodeId: nodes[(i + 1) % 4].id,
    areaId: 'bed',
  }))
  const props = { nodes, walls, tool: 'resize', openings: [] }

  it('selects a wall by touch, shortens it along a slope and stops before flipping the room', () => {
    const onMoveRoom = vi.fn()
    const onPlanError = vi.fn()
    renderPlan({ ...props, onMoveRoom, onPlanError })
    const canvas = screen.getByLabelText('Floor plan canvas')
    pointer(canvas, 'pointerdown', 512, 210, 'touch')
    pointer(canvas, 'pointerup', 512, 210, 'touch')
    expect(onMoveRoom).not.toHaveBeenCalled()
    const handle = screen.getByLabelText('Drag wall in or out')
    pointer(handle, 'pointerdown', 514, 214, 'touch')
    pointer(handle, 'pointermove', 428, 218, 'touch')
    expect(screen.getByText('11′ wall')).toBeTruthy()
    expect(screen.getByLabelText('Wall magnifier')).toBeTruthy()
    pointer(handle, 'pointerup', 428, 218, 'touch')
    const expected = [
      { id: '1', x: 16, y: 1 },
      { id: '2', x: 16, y: 12 },
    ]
    expect(onMoveRoom).toHaveBeenCalledWith(expected)
    const inches = screen.getByLabelText('Wall offset in inches')
    fireEvent.change(inches, { target: { value: '48' } })
    fireEvent.click(screen.getByLabelText('Move wall left'))
    expect(onMoveRoom).toHaveBeenNthCalledWith(2, expected)
    fireEvent.change(inches, { target: { value: '250' } })
    fireEvent.click(screen.getByLabelText('Move wall left'))
    expect(onMoveRoom).toHaveBeenCalledTimes(2)
    expect(onPlanError).toHaveBeenCalled()
  })

  it('drags a wall directly and lets a single end change angle independently', () => {
    const onMoveRoom = vi.fn()
    const onMoveNode = vi.fn()
    renderPlan({ ...props, onMoveRoom, onMoveNode })
    const canvas = screen.getByLabelText('Floor plan canvas')
    pointer(canvas, 'pointerdown', 509, 160, 'touch')
    pointer(canvas, 'pointermove', 423, 175, 'touch')
    pointer(canvas, 'pointerup', 423, 175, 'touch')
    expect(onMoveRoom).toHaveBeenCalledWith([
      { id: '1', x: 16, y: 1 },
      { id: '2', x: 16, y: 12 },
    ])
    const end = screen.getAllByLabelText('Corner')[0]
    pointer(end, 'pointerdown', 514, 86, 'touch')
    pointer(end, 'pointermove', 450, 150, 'touch')
    expect(screen.getByText(/°$/)).toBeTruthy()
    pointer(end, 'pointerup', 450, 150, 'touch')
    expect(onMoveNode).toHaveBeenCalledWith('1', 17, 3)
    expect(onMoveRoom).toHaveBeenCalledTimes(1)
  })

  it('keeps interior drags for moving the entire room', () => {
    const onMoveRoom = vi.fn()
    renderPlan({ ...props, onMoveRoom })
    const canvas = screen.getByLabelText('Floor plan canvas')
    pointer(canvas, 'pointerdown', 300, 240, 'touch')
    pointer(canvas, 'pointermove', 343, 240, 'touch')
    pointer(canvas, 'pointerup', 343, 240, 'touch')
    expect(onMoveRoom).toHaveBeenCalledWith(
      expect.arrayContaining(nodes.map((n) => ({ ...n, x: n.x + 2 }))),
    )
  })

  it('slides a diagonal between vertical walls and cancels a second touch without saving', () => {
    const onMoveRoom = vi.fn()
    renderPlan({ ...props, onMoveRoom })
    const canvas = screen.getByLabelText('Floor plan canvas')
    pointer(canvas, 'pointerdown', 300, 139, 'touch')
    pointer(canvas, 'pointermove', 300, 161, 'touch')
    const second = new MouseEvent('pointerdown', {
      bubbles: true,
      clientX: 200,
      clientY: 250,
    })
    Object.defineProperty(second, 'isPrimary', { value: false })
    fireEvent(canvas, second)
    pointer(canvas, 'pointerup', 300, 161, 'touch')
    expect(onMoveRoom).not.toHaveBeenCalled()
    pointer(canvas, 'pointerdown', 300, 139, 'touch')
    pointer(canvas, 'pointermove', 300, 161, 'touch')
    pointer(canvas, 'pointerup', 300, 161, 'touch')
    expect(onMoveRoom).toHaveBeenCalledWith([
      { id: '0', x: 0, y: 6.03 },
      { id: '1', x: 20, y: 1.03 },
    ])
  })
})
