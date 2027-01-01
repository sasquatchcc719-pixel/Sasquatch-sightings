'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useInsetCorner } from './inset-corner'
import { useDrawnRoom, WallMeasurements } from './drawn-room'
import { cornerAngle, drawPoint, squareEnd } from '@/lib/ops/restoration-drawn-room'
import { Minus, Plus, Scan, MoveVertical } from 'lucide-react'
import { type Aim, WallMagnifier, WallOffset, resizedEnds, shiftedEnds, slideTarget, wallNormal } from './wall-precision'
import { EquipmentPreview, OffMapEquipment, useEquipmentDrag } from './off-map-equipment'
import type { PlanAction } from '@/lib/ops/restoration-plan-edits'
import {
  centeredOpening, closetCorners, closetEdges, closetFromDiagonal, closetWalls, closetSide, cutWallAtClosetDoors,
  fitClosetOpening, roomAt, rotate, roundFeet, slideClosetWall, type ClosetOpening, type ClosetRun, type MappedCloset, type Point,
} from '@/lib/ops/restoration-plan-geometry'
import { BAND_PIN_CLASS, type MoistureBand } from '@/lib/ops/restoration-moisture'
import {
  endPointForLength,
  findNodeNear,
  findLoops,
  formatFeetInches,
  loopAt,
  loopContains,
  offsetNodes,
  openingPosition,
  projectOntoWall,
  clampOpeningOffset,
  TAP_SLOP_PX,
  resolveWalls,
  snapToGrid,
  wallNear,
  type PlanNode,
  type PlanWall,
  type ResolvedWall,
  type WallOpening,
} from '@/lib/ops/restoration-walls'

/**
 * Wall-based floor plan editor.
 *
 * Walls are the thing you draw; corners are shared, so dragging one moves every
 * wall meeting there. A wall that closes nothing is a pony wall, which is what
 * the previous room-polygon version could not represent at all.
 *
 * Tools:
 *  - wall    : drag to draw a wall; ends snap to nearby corners so rooms close
 *  - corner  : drag a corner to move it, with every attached wall following
 *  - door    : tap a wall to host a door on it (never in open floor)
 *  - pin     : log material readings
 */

export type PlanPin = {
  id: string
  kind: 'equipment' | 'reading'
  label: string
  /** Two letters on an equipment pin, so a dehu reads differently to a fan. */
  glyph?: string
  roomName?: string
  movedAt?: string
  /**
   * A dehumidifier is a box on the floor, not a point. Drawn square and larger
   * so the plan reads like the room does — you can see what is standing where.
   */
  shape?: 'dot' | 'box'
  xFt: number | null
  yFt: number | null
  value?: number | null
  /** Where the latest reading sits against this point's dry standard. */
  band?: MoistureBand
  removed?: boolean
}

/**
 * `move` is the default and the safe one: it pans, pinch-zooms, and selects
 * what you tap. Every other tool draws or places something, and having `wall`
 * lead meant Charles drew walls across a finished plan while trying to reach a
 * reading point on a phone.
 */
export type WallPlanTool = 'move' | 'wall' | 'resize' | 'corner' | 'door' | 'pin' | 'attach' | 'pivot' | 'inset' | 'detach' | 'closet'

type Props = {
  controlsPanel?: { className: string; menu: React.ReactNode; footer: React.ReactNode }
  fullScreen?: boolean
  planVersion?: string
  onCancelInset?: () => void
  onReviewRoom?: () => void
  closets?: MappedCloset[]
  closetDraft?: MappedCloset | null
  adjustCloset?: boolean
  automaticDoor?: boolean
  onClosetDraft?: (draft: MappedCloset) => void
  saving?: boolean
  onPlanEdit?: (action: PlanAction) => void
  onPlanError?: (message: string) => void
  nodes: PlanNode[]
  walls: PlanWall[]
  openings: WallOpening[]
  pins: PlanPin[]
  roomNames?: Record<string, string>
  attachWallId?: string
  roomPreview?: { corners: Array<{ x: number; y: number }>; wallIds: string[]; name: string }
  onAttachWall?: (wallId: string, offsetFt: number) => void
  tool: WallPlanTool
  selectedPinId?: string | null
  positionSaving?: boolean
  visitId?: string | null
  pinEditor?: React.ReactNode
  airControls?: React.ReactNode
  onDrawWall?: (segment: { x1: number; y1: number; x2: number; y2: number }) => void
  /** Typed length: move this wall's end node so it measures exactly this. */
  onSetWallLength?: (wallId: string, endNodeId: string, x: number, y: number) => void
  onMoveNode?: (nodeId: string, x: number, y: number) => void
  /** Drag a whole room: every corner of the loop moves together. */
  onMoveRoom?: (moves: Array<{ id: string; x: number; y: number }>) => void
  /** What the Door tool places, and how wide. */
  openingKind?: WallOpening['kind']
  openingWidthFt?: number
  selectedOpeningId?: string | null
  onPlaceDoor?: (wallId: string, offsetFt: number) => void
  onMoveOpening?: (openingId: string, wallId: string, offsetFt: number) => void
  onSelectOpening?: (openingId: string | null) => void
  onDeleteWall?: (wallId: string) => void
  onDeleteOpening?: (openingId: string) => void
  onDropPin?: (position: { xFt: number; yFt: number }) => void
  onPinClick?: (pin: PlanPin) => void
  /** Drag an equipment pin to a new spot. Readings stay put; gear moves. */
  onMovePin?: (pinId: string, xFt: number, yFt: number) => void
}

export function WallPlan({
  controlsPanel,
  fullScreen = false,
  planVersion,
  onCancelInset,
  onReviewRoom,
  closets = [],
  closetDraft,
  adjustCloset,
  automaticDoor,
  onClosetDraft,
  saving,
  onPlanEdit,
  onPlanError,
  nodes,
  walls,
  openings,
  pins,
  roomNames,
  attachWallId,
  roomPreview,
  onAttachWall,
  tool,
  selectedPinId,
  positionSaving = false,
  visitId,
  pinEditor,
  airControls,
  onDrawWall,
  onSetWallLength,
  onMoveNode,
  onMoveRoom,
  openingKind = 'doorway',
  openingWidthFt = 3,
  selectedOpeningId,
  onPlaceDoor,
  onMoveOpening,
  onSelectOpening,
  onDeleteWall,
  onDeleteOpening,
  onDropPin,
  onPinClick,
  onMovePin,
}: Props) {
  const [pivotChoices, setPivotChoices] = useState<Array<{ wallId: string; offsetFt: number; name: string }>>([])
  const [doorDrag, setDoorDrag] = useState<{
    run: ClosetRun
    opening: ClosetOpening
    part: 'start' | 'end' | 'middle'
    down: number
  } | null>(null)
  const [closetDrag, setClosetDrag] = useState<{
    start: Point
    original?: MappedCloset
    side?: number
    fixed?: Point
    preview?: MappedCloset
  } | null>(null)
  const readingMode = tool === 'pin'
  const pinsActive = readingMode || tool === 'move'
  const readingPan = useRef(false)
  const canvas = useRef<HTMLDivElement | null>(null)
  const [selectedUnit, setSelectedUnit] = useState<{ id: string; visitId?: string | null } | null>(null)
  const offMap = tool === 'move' && onMovePin
    ? pins
        .filter(pin => pin.kind === 'equipment' && !pin.removed && (pin.xFt == null || pin.yFt == null))
        // The first unit in each stack is the one dragged back onto the map.
        .sort((a, b) => (b.movedAt ?? '').localeCompare(a.movedAt ?? ''))
    : []
  const placing = selectedUnit && selectedUnit.visitId === visitId
    ? offMap.find(pin => pin.id === selectedUnit.id)
    : undefined
  if (selectedUnit && !placing) setSelectedUnit(null)
  if (tool !== 'pivot' && pivotChoices.length) setPivotChoices([])
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const node = canvas.current!
    function measure() {
      const width = node.clientWidth
      const height = fullScreen ? node.clientHeight : 0
      setSize(old => old.width === width && old.height === height ? old : { width, height })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [fullScreen])
  /**
   * Pan and zoom, in screen pixels and a plain multiplier.
   *
   * A reading pin is 24px across. On a phone showing a thirty-foot basement
   * that is a target you cannot hit, which is how Charles ended up drawing
   * walls while trying to tap a point.
   */
  const [closetFocus, setClosetFocus] = useState<MappedCloset | null>(null)
  const [mapZoom, setZoom] = useState(1)
  const [mapPan, setPan] = useState({ x: 0, y: 0 })
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null)
  const [aim, setAim] = useState<Aim | null>(null)
  const [shift, setShift] = useState<{
    wall: ResolvedWall
    down: Point
    offset: number
    moves?: PlanNode[] | null
    hit?: ReturnType<typeof slideTarget>
  } | null>(null)
  const cornerDown = useRef<Point | null>(null)
  const canSelectWall = tool === 'move' || tool === 'resize'
  if (!canSelectWall && selectedWallId) setSelectedWallId(null)
  if (!canSelectWall && shift) setShift(null)
  /** Live pointers, so two fingers can be told from one. */
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const wallDown = useRef<Point | null>(null)
  const pinchRef = useRef<{ distance: number; zoom: number; x: number; y: number } | null>(null)
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(
    null,
  )
  const [draft, setDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
  const [freeAngle, setFreeAngle] = useState(false)
  if (tool !== 'wall' && freeAngle) setFreeAngle(false)
  const [nodeDrag, setNodeDrag] = useState<(PlanNode & { joinTo?: string }) | null>(null)
  const [editingWallId, setEditingWallId] = useState<string | null>(null)
  const [lengthDraft, setLengthDraft] = useState('')
  // Only the editing tools claim taps on a length label. Under the Wall tool a
  // label sitting mid-room would otherwise block the exact spot you want to
  // start a wall from — which is usually the middle of a room.
  const labelsInteractive = tool === 'resize' || tool === 'corner' || tool === 'attach'

  /**
   * A door being touched. `grabFt` is where along the door you took hold of it,
   * so it slides under your finger instead of jumping its left edge to the
   * cursor; `downX`/`downY` are where the finger landed, which is the only
   * reliable way to tell a tap from a drag — comparing the computed offset
   * treated every tap in the middle of a door as a two-foot move, so a door
   * could be dragged but never selected, and never deleted.
   */
  const [openingDrag, setOpeningDrag] = useState<{
    id: string
    wallId: string
    offsetFt: number
    grabFt: number
    downX: number
    downY: number
    moved: boolean
  } | null>(null)

  const [roomDrag, setRoomDrag] = useState<{
    ids: string[]
    fromX: number
    fromY: number
    dx: number
    dy: number
  } | null>(null)

  const liveNodes = useMemo(() => {
    if (shift?.moves) {
      const ends = shift.moves
      return nodes.map(n => ends.find(p => p.id === n.id) ?? n)
    }
    const withNode = nodes.map((n) =>
      nodeDrag?.id === n.id ? { ...n, x: nodeDrag.x, y: nodeDrag.y } : n,
    )
    return roomDrag ? offsetNodes(withNode, roomDrag.ids, roomDrag.dx, roomDrag.dy) : withNode
  }, [nodes, nodeDrag, roomDrag, shift])
  const resolved = useMemo(() => resolveWalls(liveNodes, walls), [liveNodes, walls])
  const activeWallId = shift?.wall.id ?? selectedWallId
  const selectedWall = canSelectWall && selectedWallId && resolved.find(w => w.id === activeWallId)
  const cornerDegrees = nodeDrag && cornerAngle(resolved, nodeDrag)

  const previewWallIds = new Set(roomPreview?.wallIds)
  const roomLabels = useMemo(() => {
    if (!roomNames) return []
    return Object.entries(roomNames).flatMap(([id, name]) => {
      const [loop] = findLoops(resolved.filter((wall) => wall.areaId === id))
      if (!loop) return []
      const points = loop.map((nodeId) => liveNodes.find((node) => node.id === nodeId)!)
      const y = points.reduce((sum, p) => sum + p.y, 0) / points.length
      let x = points.reduce((sum, p) => sum + p.x, 0) / points.length
      // A deep inset can put the average vertex inside the cutout. Center
      // the label on the widest stretch of floor at this height instead.
      if (!loopContains(points, loop, x, y)) {
        const hits = points.flatMap((a, i) => {
          const b = points[(i + 1) % points.length]
          return (a.y > y) === (b.y > y) ? [] : [a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)]
        }).sort((a, b) => a - b)
        let widest = 0
        for (let i = 0; i + 1 < hits.length; i += 2) {
          if (hits[i + 1] - hits[i] <= widest) continue
          widest = hits[i + 1] - hits[i]
          x = hits[i] + widest / 2
        }
      }
      return [{ id, name, x, y }]
    })
  }, [liveNodes, resolved, roomNames])

  const bounds = useMemo(() => {
    const points = [...nodes, ...(roomPreview?.corners ?? [])]
    const xs = points.map((n) => n.x)
    const ys = points.map((n) => n.y)
    if (xs.length === 0) return { minX: 0, minY: 0, maxX: 30, maxY: 20 }
    // Fit the actual rooms when expanded. The inline editor retains its
    // original working area for adding walls.
    if (fullScreen) return {
      minX: Math.min(...xs), minY: Math.min(...ys),
      maxX: Math.max(...xs), maxY: Math.max(...ys),
    }
    return {
      minX: Math.min(...xs, 0),
      minY: Math.min(...ys, 0),
      maxX: Math.max(...xs, 20),
      maxY: Math.max(...ys, 15),
    }
  }, [nodes, roomPreview, fullScreen])

  const paddingFt = tool === 'wall' ? 6 : fullScreen ? 2 : 4
  const planWidthFt = bounds.maxX - bounds.minX + paddingFt * 2
  const planHeightFt = bounds.maxY - bounds.minY + paddingFt * 2
  const scale = fullScreen && height
    ? Math.min(width / planWidthFt, height / planHeightFt)
    : width / planWidthFt
  const heightPx = fullScreen ? height : Math.max(240, planHeightFt * scale)
  const centerX = fullScreen ? (width - planWidthFt * scale) / 2 : 0
  const centerY = fullScreen ? (heightPx - planHeightFt * scale) / 2 : 0

  function fitPlan() {
    setZoom(1)
    setPan({ x: 0, y: 0 })
    setClosetFocus(null)
  }
  useLayoutEffect(fitPlan, [fullScreen])

  // Keep a small closet large enough to grab on a phone. Freeze the view
  // at its initial size so the drawing never shifts underneath a drag.
  const focus = closetDraft && closetFocus
  let zoom = mapZoom
  let pan = { x: mapPan.x + centerX, y: mapPan.y + centerY }
  if (focus && scale > 0) {
    const points = closetCorners(focus)
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    const pixelsPerFoot = Math.min(
      72 / Math.min(focus.width, focus.depth),
      width * 0.62 / (Math.max(...xs) - Math.min(...xs)),
      heightPx * 0.62 / (Math.max(...ys) - Math.min(...ys)),
    )
    if (pixelsPerFoot > scale * mapZoom * 1.1) {
      zoom = pixelsPerFoot / scale
      pan = {
        x: width / 2 - ((xs[0] + xs[2]) / 2 - bounds.minX + paddingFt) * pixelsPerFoot,
        y: heightPx / 2 - ((ys[0] + ys[2]) / 2 - bounds.minY + paddingFt) * pixelsPerFoot,
      }
    }
  }

  // Keep the same point of the plan under the pinch midpoint as the fingers
  // spread and move. The zoom buttons use the center of the viewport.
  function zoomAt(next: number, anchor?: { x: number; y: number }, x = width / 2, y = heightPx / 2) {
    const target = Math.max(0.5, Math.min(6, next))
    setPan({
      x: x - (anchor?.x ?? (x - pan.x) / zoom) * target - centerX,
      y: y - (anchor?.y ?? (y - pan.y) / zoom) * target - centerY,
    })
    setZoom(target)
  }

  const snapReach = (pointerType: string) =>
    pointerType === 'touch' ? Math.max(0.4, Math.min(0.7, 11 / (scale * zoom))) : 0.4
  const cornerReach = (pointerType: string) => Math.min(1.5, (pointerType === 'touch' ? 20 : 10) / (scale * zoom))

  /** Screen pixels -> plan feet, through the pan and zoom. */
  const toPlan = (clientX: number, clientY: number, rect: DOMRect) => ({
    xFt:
      (clientX - rect.left - pan.x) / (scale * zoom || 1) + bounds.minX - paddingFt,
    yFt:
      (clientY - rect.top - pan.y) / (scale * zoom || 1) + bounds.minY - paddingFt,
  })

  const toScreen = (xFt: number, yFt: number) => ({
    left: (xFt - bounds.minX + paddingFt) * scale * zoom + pan.x,
    top: (yFt - bounds.minY + paddingFt) * scale * zoom + pan.y,
  })

  function fingerAt(event: React.PointerEvent): Point {
    const el = canvas.current!
    const p = toPlan(event.clientX - el.clientLeft, event.clientY - el.clientTop, el.getBoundingClientRect())
    return { x: p.xFt, y: p.yFt }
  }

  // A short return may be narrower than a thumb. Put its slide handle
  // beside the wall so both endpoint handles remain available.
  const mid = selectedWall && toScreen((selectedWall.start.x + selectedWall.end.x) / 2, (selectedWall.start.y + selectedWall.end.y) / 2)
  let handle = mid
  if (mid && selectedWall && selectedWall.lengthFt * scale * zoom < 84) {
    const n = wallNormal(selectedWall)
    const distance = (width / 2 - mid.left) * n.x + (heightPx / 2 - mid.top) * n.y > 0 ? 46 : -46
    handle = { left: mid.left + n.x * distance, top: mid.top + n.y * distance }
  }

  function placeExisting(id: string, clientX: number, clientY: number) {
    const rect = canvas.current?.getBoundingClientRect()
    if (positionSaving || !rect || !scale || clientX < rect.left || clientX >= rect.right ||
      clientY < rect.top || clientY >= rect.bottom) return
    const { xFt, yFt } = toPlan(clientX - canvas.current!.clientLeft, clientY - canvas.current!.clientTop, rect)
    setSelectedUnit(null)
    onMovePin?.(id, roundFeet(xFt), roundFeet(yFt))
  }

  const inset = useInsetCorner({
    active: tool === 'inset', version: planVersion, nodes, walls, openings, closets, roomNames,
    pixelsPerFt: scale * zoom, toScreen, saving, onPlanEdit, onCancelInset,
  })

  const equipmentDrag = useEquipmentDrag(canvas, placeExisting, positionSaving, visitId)
  const drawn = useDrawnRoom({
    active: tool === 'wall', nodes, walls, roomNames, saving, onPlanEdit,
    onReviewRoom: canSelectWall || tool === 'corner' || tool === 'pivot' ? onReviewRoom : undefined,
  })
  const roomNotice = !nodeDrag && !shift && !roomDrag && !editingWallId && !pivotChoices.length &&
    !placing && !equipmentDrag.preview && drawn?.notice
  const boundaryFor = (areaId: string) => resolved.filter(w => w.areaId === areaId)
  const activeCloset = closetDrag?.preview ?? closetDraft
  const visibleClosets = closets.filter(c => c.id !== activeCloset?.id && !walls.some(w => w.areaId === c.areaId && previewWallIds.has(w.id)))
    .map(c => {
      if (roomDrag && walls.some(w => w.areaId === c.areaId && roomDrag.ids.includes(w.startNodeId))) {
        return { ...c, x: c.x + roomDrag.dx, y: c.y + roomDrag.dy }
      }
      return c
    })
  if (activeCloset) visibleClosets.push(activeCloset)
  const closetShapes = visibleClosets.map(c => {
    const active = c === activeCloset
    const shape = active && adjustCloset ? { ...c, opening: null } : c
    return { id: c.id, active, ...closetWalls(shape, boundaryFor(c.areaId)) }
  })
  const closetGaps = closetShapes.flatMap(c => c.gap ? [c.gap] : [])

  function closetAt(x: number, y: number) {
    const slop = 4 / (scale * zoom)
    return (closetDraft ? [closetDraft] : closets).find(c => {
      const p = rotate({ x: x - c.x, y: y - c.y }, -c.angle)
      return p.x >= -slop && p.y >= -slop && p.x <= c.width + slop && p.y <= c.depth + slop
    })
  }

  function startOpeningDrag(c: MappedCloset, x: number, y: number) {
    const edges = closetEdges(c)
    const old = c.opening
    // When the opening reaches a corner, its gold handle shares a point
    // with the next wall. Let the handle win over that wall on a phone.
    const edge = old && edges[old.side]
    const handle = Math.min(11 / (scale * zoom), (old?.widthFt ?? 0) / 3)
    const near = edge && projectOntoWall(edge, x, y)
    const onHandle = old && near && near.distanceFt <= handle &&
      (Math.abs(near.offsetFt - old.offsetFt) <= handle || Math.abs(near.offsetFt - old.offsetFt - old.widthFt) <= handle)
    const hit = onHandle && edge ? { wall: edge, ...near } : wallNear(edges, x, y, 20 / (scale * zoom))
    if (!hit) return
    const side = Number(hit.wall.id)
    const at = hit.offsetFt
    const run = closetSide(c, side)
    let part: 'start' | 'end' | 'middle' = 'middle'
    let opening = centeredOpening(run, old?.widthFt ?? 3, at)
    if (old && old.side === side && at >= old.offsetFt - handle && at <= old.offsetFt + old.widthFt + handle) {
      opening = old
      if (Math.abs(at - old.offsetFt) <= handle) part = 'start'
      else if (Math.abs(at - old.offsetFt - old.widthFt) <= handle) part = 'end'
    } else onClosetDraft?.({ ...c, opening })
    setDoorDrag({ run, opening, part, down: at })
  }

  const resizeLimit = 'Stop before the corners meet. Drag an end dot to change the angle.'
  function wallMoves(wall: ResolvedWall, offset: number) {
    return tool === 'resize'
      ? resizedEnds(wall, offset, resolveWalls(nodes, walls))
      : shiftedEnds(wall, offset)
  }

  function moveShift(event: React.PointerEvent) {
    event.stopPropagation()
    if (!shift) return
    const { wall, down } = shift
    const finger = fingerAt(event)
    const n = wallNormal(wall)
    const travel = (finger.x - down.x) * n.x + (finger.y - down.y) * n.y
    const moved = Math.abs(travel) * scale * zoom >= TAP_SLOP_PX
    // Only a fixed-length slide can snap to a perpendicular target.
    let hit
    if (moved && tool === 'move') {
      const excluded = new Set(walls.filter(w => (wall.areaId && w.areaId === wall.areaId) ||
        [wall.startNodeId, wall.endNodeId].some(id => w.startNodeId === id || w.endNodeId === id))
        .flatMap(w => [w.startNodeId, w.endNodeId]))
      hit = slideTarget(wall, nodes.filter(n => !excluded.has(n.id)), travel, snapReach(event.pointerType))
    }
    const offset = hit?.offset ?? (moved ? snapToGrid(travel, 1 / 12) : 0)
    const moves = wallMoves(wall, offset)
    setShift({ ...shift, offset, moves, hit })
    if (!moves || !moved) return setAim(null)
    const [a, b] = moves
    const point = hit?.point ?? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    setAim({ finger, activeWall: wall.id, point, snap: hit ? 'corner' : undefined })
  }

  function finishShift(event: React.PointerEvent) {
    event.stopPropagation()
    if (!shift) return
    const { wall, offset, hit, moves } = shift
    setShift(null)
    setSelectedWallId(wall.id)
    if (!offset) return
    if (!moves) return onPlanError?.(resizeLimit)
    if (onPlanEdit && hit && !walls.some(w => w.areaId && (w.startNodeId === hit.source || w.endNodeId === hit.source))) {
      onPlanEdit({ type: 'move', moves: moves.map(p => p.id === hit.source ? { ...p, joinTo: hit.point.id } : p) })
    } else onMoveRoom?.(moves)
  }

  const zoomControls = fullScreen && !closetDraft && !placing && (tool !== 'inset' || height > 320) && (
    <div data-map-zoom role="group" aria-label="Map zoom"
      className="bg-background/95 absolute bottom-2 left-2 z-10 flex rounded-lg border shadow-lg"
      onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      <button type="button" className="grid size-11 place-items-center" aria-label="Zoom out"
        onClick={() => zoomAt(zoom / 1.3)}><Minus className="size-5" /></button>
      <button type="button" className="flex items-center gap-1 border-x px-3 text-sm font-medium"
        onClick={fitPlan}><Scan className="size-4" /> Fit</button>
      <button type="button" className="grid size-11 place-items-center" aria-label="Zoom in"
        onClick={() => zoomAt(zoom * 1.3)}><Plus className="size-5" /></button>
    </div>
  )

  const controls = (
    <>
    {inset?.controls}
    {tool === 'wall' && (
      <div role="group" aria-label="Wall angle" className="mb-1 grid shrink-0 grid-cols-2 gap-1">
        {['90° snap', 'Free angle'].map((label, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={freeAngle === (index === 1)}
            disabled={!!draft || saving}
            onClick={() => setFreeAngle(index === 1)}
            className="border-border bg-background h-10 rounded-lg border text-sm font-medium aria-pressed:border-sky-600 aria-pressed:bg-sky-600 aria-pressed:text-white"
          >
            {label}
          </button>
        ))}
      </div>
    )}
    {drawn?.controls}
    {selectedWall && <WallOffset key={selectedWall.id} wall={selectedWall}
      saving={saving || !!shift || !!nodeDrag || !!roomDrag} offset={shift?.offset}
      move={onMoveRoom ? feet => {
        const moves = wallMoves(selectedWall, feet)
        if (moves) onMoveRoom(moves)
        else onPlanError?.(resizeLimit)
      } : undefined}
      remove={() => { onDeleteWall?.(selectedWall.id); setSelectedWallId(null) }}
      close={() => setSelectedWallId(null)} />}
    </>
  )

  return (
    <>
    {controlsPanel ? (
      <div className={controlsPanel.className}>
        {controlsPanel.menu}
        <div data-plan-actions className="contents">{controls}</div>
        {controlsPanel.footer}
        {zoomControls}
      </div>
    ) : controls}
    <div
      aria-label="Floor plan canvas"
      aria-busy={saving}
      inert={saving}
      ref={canvas}
      className={`border-border/60 relative touch-none overflow-hidden rounded-lg border bg-slate-50 select-none dark:bg-slate-900 ${
        ['wall', 'door', 'attach', 'closet', 'pivot', 'detach'].includes(tool) || readingMode || placing
          ? 'cursor-crosshair'
          : tool === 'resize'
            ? 'cursor-move'
            : ''
      }`}
      style={fullScreen ? { flex: 1, minHeight: 0 } : { height: heightPx }}
      onKeyDown={event => { if (event.key === 'Escape') setSelectedUnit(null) }}
      onPointerDownCapture={event => {
        // Never let a second finger take over and commit a room or wall move.
        if (tool !== 'resize' || event.isPrimary !== false) return
        event.stopPropagation()
        setAim(null)
        setShift(null)
        setRoomDrag(null)
        setNodeDrag(null)
      }}
      onPointerDown={(event) => {
        if (scale <= 0 || placing) return
        const rect = event.currentTarget.getBoundingClientRect()

        if (tool === 'move' || tool === 'inset' || tool === 'wall' || readingMode) {
          pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            // Capture is a nicety.
          }
          const points = [...pointersRef.current.values()]
          if (readingMode) readingPan.current = points.length > 1
          if (points.length === 2) {
            // A second finger takes over even if the first started a wall.
            setDraft(null)
            setAim(null)
            pinchRef.current = {
              distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
              zoom,
              x: ((points[0].x + points[1].x) / 2 - rect.left - pan.x) / zoom,
              y: ((points[0].y + points[1].y) / 2 - rect.top - pan.y) / zoom,
            }
            panStartRef.current = null
          } else if (points.length === 1) {
            if (tool === 'wall') {
              const finger = fingerAt(event)
              // Decide once at touch-down. Crossing a wall while panning must
              // never start a draft. Keep the hit area stable at every zoom.
              const reach = (event.pointerType === 'touch' ? 12 : 10) / (scale * zoom)
              const hit = wallNear(resolved, finger.x, finger.y, reach)
              if (!resolved.length || hit) {
                const point = drawPoint(liveNodes, resolved, finger.x, finger.y, reach)
                const corner = findNodeNear(nodes, point.x, point.y, 0.012)
                wallDown.current = { x: event.clientX, y: event.clientY }
                setAim({ point, finger, snap: corner ? 'corner' : hit ? 'wall' : undefined })
                setDraft({ x1: point.x, y1: point.y, x2: point.x, y2: point.y })
                return
              }
            }
            panStartRef.current = {
              x: event.clientX,
              y: event.clientY,
              panX: mapPan.x,
              panY: mapPan.y,
            }
          }
          return
        }

        if (tool === 'closet') {
          const { xFt, yFt } = toPlan(event.clientX, event.clientY, rect)
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional in embedded browsers. */ }
          if (closetDraft && !adjustCloset) {
            startOpeningDrag(closetDraft, xFt, yFt)
            return
          }
          if (closetDraft) {
            const hit = wallNear(closetEdges(closetDraft), xFt, yFt, 14 / (scale * zoom))
            if (hit) {
              const side = Number(hit.wall.id)
              const across = side % 2 ? closetDraft.width : closetDraft.depth
              // Preserve a grab area in the center even on narrow closets.
              if (hit.distanceFt <= across * 0.3 || !closetAt(xFt, yFt)) {
                setClosetDrag({ start: { x: xFt, y: yFt }, original: closetDraft, side })
                return
              }
            }
          }
          const start = { x: snapToGrid(xFt), y: snapToGrid(yFt) }
          const original = closetAt(xFt, yFt)
          if (Boolean(closetDraft) !== Boolean(original)) return
          setClosetDrag({ start, original })
          return
        }

        if (tool === 'resize' && onMoveRoom) {
          if (shift || nodeDrag || roomDrag) return
          const down = fingerAt(event)
          const hit = wallNear(resolved, down.x, down.y, (event.pointerType === 'touch' ? 16 : 9) / (scale * zoom))
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional. */ }
          // Decide on press. Do not open the controls and shift the canvas
          // under a moving finger until the drag has ended.
          if (hit) {
            setShift({ wall: hit.wall, down, offset: 0 })
            return
          }
          const loop = loopAt(liveNodes, resolved, down.x, down.y)
          if (!loop) {
            setSelectedWallId(null)
            return
          }
          setRoomDrag({ ids: loop, fromX: down.x, fromY: down.y, dx: 0, dy: 0 })
          return
        }
      }}
      onPointerMove={(event) => {
        if (tool === 'move' || tool === 'inset' || tool === 'wall' || readingMode) {
          if (!pointersRef.current.has(event.pointerId)) return
          pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          const points = [...pointersRef.current.values()]

          if (points.length >= 2 && pinchRef.current) {
            const distance = Math.hypot(
              points[0].x - points[1].x,
              points[0].y - points[1].y,
            )
            if (pinchRef.current.distance > 0) {
              const rect = event.currentTarget.getBoundingClientRect()
              const start = pinchRef.current
              zoomAt(start.zoom * distance / start.distance, start,
                (points[0].x + points[1].x) / 2 - rect.left,
                (points[0].y + points[1].y) / 2 - rect.top)
            }
            return
          }

          const start = panStartRef.current
          if (start) {
            if (readingMode && !readingPan.current) {
              if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < TAP_SLOP_PX) return
              readingPan.current = true
            }
            setPan({
              x: start.panX + (event.clientX - start.x),
              y: start.panY + (event.clientY - start.y),
            })
            return
          }
        }

        if (shift) return moveShift(event)
        if (doorDrag && closetDraft) {
          const { xFt, yFt } = toPlan(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
          const { opening, part, run, down } = doorDrag
          const { offsetFt } = projectOntoWall(closetEdges(closetDraft)[run.side], xFt, yFt)
          const delta = snapToGrid(offsetFt - down, 0.25)
          const left = opening.offsetFt, right = left + opening.widthFt
          const min = Math.min(0.5, opening.widthFt)
          const from = part === 'start' ? Math.max(run.from, Math.min(right - min, left + delta)) : left
          const to = part === 'end' ? Math.min(run.to, Math.max(left + min, right + delta)) : right
          const next = part === 'middle'
            ? centeredOpening(run, opening.widthFt, (left + right) / 2 + delta)
            : { side: run.side, offsetFt: roundFeet(from), widthFt: roundFeet(to - from) }
          onClosetDraft?.({ ...closetDraft, opening: next })
          return
        }
        if (closetDrag) {
          const { xFt, yFt } = toPlan(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
          const end = { x: snapToGrid(xFt), y: snapToGrid(yFt) }
          const { start, original, fixed, side } = closetDrag
          if (original && side !== undefined) {
            const preview = slideClosetWall(original, side, { x: xFt - start.x, y: yFt - start.y }, boundaryFor(original.areaId))
            setClosetDrag({ ...closetDrag, preview })
            return
          }
          const preview = original && !fixed
            ? { ...original, x: original.x + end.x - start.x, y: original.y + end.y - start.y }
            : { ...original, ...closetFromDiagonal(fixed ?? start, end, original?.angle ?? 0), id: original?.id ?? '', areaId: original?.areaId ?? '' }
          setClosetDrag({ ...closetDrag, preview })
          return
        }
        if (roomDrag) {
          const finger = fingerAt(event)
          const dx = finger.x - roomDrag.fromX, dy = finger.y - roomDrag.fromY
          const moved = Math.hypot(dx, dy) * scale * zoom >= TAP_SLOP_PX
          setRoomDrag({
            ...roomDrag,
            dx: moved ? snapToGrid(dx) : 0,
            dy: moved ? snapToGrid(dy) : 0,
          })
          return
        }
        if (!draft || tool !== 'wall') return
        const down = wallDown.current
        if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) < TAP_SLOP_PX) {
          setAim(null)
          if (draft.x1 !== draft.x2 || draft.y1 !== draft.y2) setDraft({ ...draft, x2: draft.x1, y2: draft.y1 })
          return
        }
        const rect = event.currentTarget.getBoundingClientRect()
        const { xFt, yFt } = toPlan(event.clientX - event.currentTarget.clientLeft, event.clientY - event.currentTarget.clientTop, rect)
        const corner = freeAngle && findNodeNear(nodes.filter(n => n.x !== draft.x1 || n.y !== draft.y1), xFt, yFt, cornerReach(event.pointerType))
        const end = freeAngle
          ? corner || drawPoint(liveNodes, resolved, xFt, yFt)
          : squareEnd(resolved, { x: draft.x1, y: draft.y1 }, { x: xFt, y: yFt }, snapReach(event.pointerType))
        const snap = findNodeNear(nodes,end.x,end.y,.012) ? 'corner' : wallNear(resolved,end.x,end.y,.01) ? 'wall' : undefined
        setAim({point:end,finger:{x:xFt,y:yFt},snap})
        setDraft({ ...draft, x2: end.x, y2: end.y })
      }}
      onPointerUp={(event) => {
        try {
          event.currentTarget.releasePointerCapture(event.pointerId)
        } catch {
          // Already released.
        }
        if (shift) return finishShift(event)
        if (doorDrag) {
          setDoorDrag(null)
          return
        }
        if (closetDrag) {
          const preview = closetDrag.preview
          setClosetDrag(null)
          if (!preview) return
          const corners = closetCorners(preview)
          const owner = preview.areaId || roomAt(nodes, walls, {
            x: (corners[0].x + corners[2].x) / 2,
            y: (corners[0].y + corners[2].y) / 2,
          })
          if (!owner || preview.width < 0.5 || preview.depth < 0.5) {
            onPlanError?.('Drag diagonally inside a saved room to draw a closet at least six inches wide and deep.')
          } else {
            // Recenter the automatic door as a new rough outline takes shape.
            // Keep the chosen size and side once the user edits the opening.
            const shape = preview.id || !automaticDoor ? preview : { ...preview, opening: null }
            const next = { ...preview, areaId: owner, opening: fitClosetOpening(shape, boundaryFor(owner)) }
            if (!closetDraft) setClosetFocus(next)
            onClosetDraft?.(next)
          }
          return
        }
        if (roomDrag) {
          if (roomDrag.dx !== 0 || roomDrag.dy !== 0) {
            const byId = new Map(nodes.map((n) => [n.id, n]))
            onMoveRoom?.(
              roomDrag.ids
                .map((id) => byId.get(id))
                .filter(Boolean)
                .map((node) => ({
                  id: node!.id,
                  x: Math.round((node!.x + roomDrag.dx) * 100) / 100,
                  y: Math.round((node!.y + roomDrag.dy) * 100) / 100,
                })),
            )
          }
          setRoomDrag(null)
          return
        }
        if (!draft) return
        const moved = Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1)
        if (moved >= 0.495 && moved * scale * zoom >= TAP_SLOP_PX) onDrawWall?.(draft)
        setDraft(null)
      }}
      onPointerUpCapture={(event) => {
        setAim(null)
        pointersRef.current.delete(event.pointerId)
        if (pointersRef.current.size < 2) pinchRef.current = null
        if (pointersRef.current.size === 0) panStartRef.current = null
      }}
      onPointerCancel={(event) => {
        setAim(null)
        setShift(null)
        pointersRef.current.delete(event.pointerId)
        pinchRef.current = null
        panStartRef.current = null
        setDraft(null)
        setClosetDrag(null)
        setDoorDrag(null)
        setNodeDrag(null)
        setRoomDrag(null)
      }}
      onClick={(event) => {
        if (placing) {
          placeExisting(placing.id, event.clientX, event.clientY)
          return
        }
        if (scale <= 0) return
        const rect = event.currentTarget.getBoundingClientRect()
        const { xFt, yFt } = toPlan(event.clientX, event.clientY, rect)

        if (tool === 'closet' && !closetDraft) {
          // Wait for the tap to complete before inserting the editor. Otherwise
          // the phone can deliver the click to a newly rendered Save or Cancel.
          const c = closetAt(xFt, yFt)
          if (c) {
            setClosetFocus(c)
            onClosetDraft?.({ ...c, opening: fitClosetOpening(c, boundaryFor(c.areaId)) })
          }
          return
        }
        if (tool === 'move') {
          // Tap a wall to select it; tap the empty plan to let it go.
          const hit = wallNear(resolved, xFt, yFt, 18 / (scale * zoom))
          setSelectedWallId(hit ? hit.wall.id : null)
          return
        }

        if (tool === 'pivot') {
          const hit = wallNear(resolved, xFt, yFt, 20 / (scale * zoom))
          setPivotChoices([])
          if (!hit) {
            onPlanError?.('Tap directly on a wall to add a pivot.')
            return
          }
          // Attached rooms have separate edges at the same location.
          const choices = resolved.flatMap(w => {
            const { distanceFt, offsetFt } = projectOntoWall(w, xFt, yFt)
            return distanceFt <= hit.distanceFt + 0.02 && offsetFt >= 0.5 && w.lengthFt - offsetFt >= 0.49
              ? [{ wallId: w.id, offsetFt, name: (w.areaId && roomNames?.[w.areaId]) || 'Wall' }]
              : []
          })
          if (choices.length > 1) setPivotChoices(choices)
          else {
            const choice = choices[0] ?? { wallId: hit.wall.id, offsetFt: hit.offsetFt }
            onPlanEdit?.({ type: 'pivot', wallId: choice.wallId, offsetFt: choice.offsetFt })
          }
          return
        }
        if (tool === 'detach') {
          const areaId = roomAt(nodes, walls, { x: xFt, y: yFt })
          if (areaId) {
            setPan({ x: 0, y: 0 })
            setZoom(1)
            onPlanEdit?.({ type: 'detach', areaId })
          } else onPlanError?.('Tap inside a saved room to detach it.')
          return
        }
        if (tool === 'attach' && onAttachWall) {
          const candidates = resolved.filter((wall) => !wall.isPartialHeight && !previewWallIds.has(wall.id))
          const hit = wallNear(candidates, xFt, yFt, 20 / (scale * zoom))
          if (hit) onAttachWall(hit.wall.id, hit.offsetFt)
          return
        }

        if (tool === 'door' && onPlaceDoor) {
          const hit = wallNear(resolved, xFt, yFt)
          if (hit) {
            // A tap that lands on a door already there means that door, not a
            // second one hidden underneath it. Two openings in the same few
            // inches are indistinguishable on screen, so this is the only
            // place the difference can be caught.
            const existing = openings.find(
              (o) =>
                o.wallId === hit.wall.id &&
                hit.offsetFt >= o.offsetFt - 0.25 &&
                hit.offsetFt <= o.offsetFt + o.widthFt + 0.25,
            )
            if (existing) {
              onSelectOpening?.(existing.id)
              return
            }
            // Centre the opening on the tap rather than starting it there, so
            // it lands where it looked like it would.
            const centred = Math.max(
              0,
              Math.min(hit.wall.lengthFt - openingWidthFt, hit.offsetFt - openingWidthFt / 2),
            )
            onPlaceDoor(hit.wall.id, centred)
          } else {
            onSelectOpening?.(null)
          }
          return
        }
        if (readingMode && !readingPan.current && onDropPin) {
          onDropPin({
            xFt: Math.round(xFt * 100) / 100,
            yFt: Math.round(yFt * 100) / 100,
          })
        }
      }}
    >
      {scale > 0 ? (
        <svg className="pointer-events-none absolute inset-0 h-full w-full">
          {/* One-foot grid, so measurements read at a glance. */}
          <defs>
            <pattern
              id="ft-grid"
              width={scale * zoom}
              height={scale * zoom}
              x={pan.x}
              y={pan.y}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${scale * zoom} 0 L 0 0 0 ${scale * zoom}`}
                fill="none"
                className="stroke-slate-300/50 dark:stroke-slate-700/50"
                strokeWidth={0.5}
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#ft-grid)" />

          {closetShapes.map(({ id, active, walls: partitions }) => {
            return (
              <g key={id} aria-label={active ? 'Closet preview' : 'Closet walls'}>
                {partitions.map((wall, i) => {
                  const a = toScreen(wall.start.x, wall.start.y)
                  const b = toScreen(wall.end.x, wall.end.y)
                  return <line key={i} x1={a.left} y1={a.top} x2={b.left} y2={b.top}
                    strokeWidth={7} strokeLinecap="butt"
                    className={active ? 'stroke-teal-500' : 'stroke-slate-700 dark:stroke-slate-300'} />
                })}
                {/* Round only joined corners. The doorway ends stay square and full width. */}
                {partitions.map(({ end }, i) => {
                  if (!partitions.some(({ start }) => Math.hypot(start.x - end.x, start.y - end.y) < 0.005)) return null
                  const p = toScreen(end.x, end.y)
                  return <circle key={`join-${i}`} cx={p.left} cy={p.top} r={3.5}
                    className={active ? 'fill-teal-500' : 'fill-slate-700 dark:fill-slate-300'} />
                })}
              </g>
            )
          })}

          {roomPreview ? (
            <polygon
              aria-label={`${roomPreview.name} placement preview`}
              points={roomPreview.corners.map(({ x, y }) => {
                const point = toScreen(x, y)
                return `${point.left},${point.top}`
              }).join(' ')}
              className="fill-sky-400/20 stroke-sky-500"
              strokeWidth={3}
              strokeDasharray="6 3"
            />
          ) : null}
          {resolved.filter((wall) => !previewWallIds.has(wall.id) && !inset?.trimmed.includes(wall.id)).flatMap((wall) =>
            cutWallAtClosetDoors(wall, closetGaps).map(({ start, end }, i) => {
              const a = toScreen(start.x, start.y)
              const b = toScreen(end.x, end.y)
              return (
                <line
                  key={wall.id + '-' + i}
                  x1={a.left}
                  y1={a.top}
                  x2={b.left}
                  y2={b.top}
                  strokeWidth={wall.isPartialHeight ? 4 : 7}
                  strokeLinecap={start === wall.start && end === wall.end ? 'round' : 'butt'}
                  strokeDasharray={wall.isPartialHeight ? '10 5' : undefined}
                  className={
                    wall.id === attachWallId
                      ? 'stroke-sky-500'
                      : wall.id === activeWallId && canSelectWall
                        ? 'stroke-sky-500'
                        : 'stroke-slate-700 dark:stroke-slate-300'
                  }
                />
              )
            }))}
          {closetShapes.map(({ id, active, gap }) => {
            if (!active || !gap) return null
            const handles = [gap.start, gap.end].map(p => toScreen(p.x, p.y))
            return (
              <g key={id} aria-label="Door opening handles">
                <line x1={handles[0].left} y1={handles[0].top} x2={handles[1].left} y2={handles[1].top}
                  className="stroke-amber-500" strokeDasharray="3 4" strokeWidth={2} />
                {handles.map((p, i) => <circle key={i} cx={p.left} cy={p.top} r={7} strokeWidth={2}
                  className="fill-amber-500 stroke-white" />)}
              </g>
            )
          })}

          {drawn?.room && (
            <polygon aria-label="Closed room preview" className="fill-sky-400/20 stroke-sky-500"
              strokeWidth={3} points={drawn.room.points.map(({ x, y }) => {
                const p = toScreen(x, y)
                return p.left + ',' + p.top
              }).join(' ')} />
          )}
          {draft ? (
            <line
              x1={toScreen(draft.x1, draft.y1).left}
              y1={toScreen(draft.x1, draft.y1).top}
              x2={toScreen(draft.x2, draft.y2).left}
              y2={toScreen(draft.x2, draft.y2).top}
              strokeWidth={7}
              strokeLinecap="round"
              className="stroke-sky-500"
            />
          ) : null}
        </svg>
      ) : null}

      {inset?.layer}
      {tool === 'pivot' && pivotChoices.length > 0 ? (
        <div className="bg-background absolute inset-x-2 top-2 z-20 flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm shadow"
          onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
          <span>Add pivot to which wall?</span>
          {pivotChoices.map(({ wallId, offsetFt, name }) => (
            <button key={wallId} type="button" className="rounded bg-sky-700 px-3 py-2 text-white"
              onClick={() => {
                setPivotChoices([])
                onPlanEdit?.({ type: 'pivot', wallId, offsetFt })
              }}>{name}</button>
          ))}
          <button type="button" className="px-2 py-1" onClick={() => setPivotChoices([])}>Cancel</button>
        </div>
      ) : null}
      {closetDraft && zoom !== mapZoom ? (
        <button type="button" className="bg-background/95 absolute top-2 right-2 z-20 rounded border px-2 py-1 text-xs"
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); setClosetFocus(null) }}>
          Full plan
        </button>
      ) : null}

      {scale > 0 && adjustCloset && closetDraft && activeCloset ? (
        <>
          {closetEdges(activeCloset).map((edge, i) => {
            const p = toScreen((edge.start.x + edge.end.x) / 2, (edge.start.y + edge.end.y) / 2)
            const angle = activeCloset.angle + i * Math.PI / 2
            return (
              <span key={i} aria-label={`Slide closet wall ${i + 1}`}
                className={`absolute z-10 cursor-grab rounded-full border-2 border-white shadow active:cursor-grabbing ${closetDrag?.side === i ? 'bg-sky-500' : 'bg-teal-700'}`}
                style={{ left: p.left, top: p.top, height: 12, width: Math.min(24, edge.lengthFt * scale * zoom * 0.48),
                  transform: `translate(-50%, -50%) rotate(${angle}rad)` }} />
            )
          })}
          {closetCorners(activeCloset).map((p, i, corners) => {
            const position = toScreen(p.x, p.y)
            return (
              <button key={i} type="button" aria-label="Resize closet"
                className="absolute z-10 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-teal-600"
                style={{ left: position.left, top: position.top }}
                onPointerDown={event => {
                  event.stopPropagation()
                  try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional in embedded browsers. */ }
                  setClosetDrag({ start: p, original: activeCloset, fixed: corners[(i + 2) % 4] })
                }} />
            )
          })}
          {closetDrag?.preview ? (
            <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-teal-800 px-2 py-1 text-sm text-white tabular-nums">
              {activeCloset.width}′ × {activeCloset.depth}′
            </span>
          ) : null}
        </>
      ) : null}

      {aim && (draft || shift || nodeDrag) && (
        <WallMagnifier aim={aim} draft={draft} walls={resolved} width={width} height={heightPx} scale={scale * zoom} toScreen={toScreen} />
      )}
      {roomNotice}
      {!roomNotice && tool === 'resize' && !nodeDrag && !roomDrag && (!activeWallId || shift?.moves === null) && (
        <span className="pointer-events-none absolute inset-x-1 top-1 z-20 text-center text-xs">
          <span className="rounded bg-slate-950/90 px-2 py-1 text-white">
            {shift?.moves === null ? resizeLimit : 'Drag a wall to resize. Tap it to adjust the ends.'}
          </span>
        </span>
      )}
      {scale > 0 && (tool === 'wall' || (selectedWall && tool === 'move')) && (
        <WallMeasurements walls={resolved} draft={draft} width={width} height={heightPx} toScreen={toScreen} />
      )}

      {scale > 0 && tool !== 'closet' && tool !== 'inset' ? [
        ...roomLabels.filter(({ id }) => !walls.some((wall) => wall.areaId === id && previewWallIds.has(wall.id))),
        ...(roomPreview ? [{
          id: 'placement-preview',
          name: roomPreview.name,
          x: roomPreview.corners.reduce((sum, point) => sum + point.x, 0) / 4,
          y: roomPreview.corners.reduce((sum, point) => sum + point.y, 0) / 4,
        }] : []),
      ].map(({ id, name, x, y }) => {
        const point = toScreen(x, y)
        const overlap = visibleClosets.find(c => {
          if (c.areaId !== id) return false
          const center = closetCorners(c)[2]
          return Math.abs((c.y + center.y) / 2 - y) * scale * zoom < 22
        })
        if (overlap) point.top += (overlap.y > y ? -1 : 1) * 24
        return (
          <span
            key={id}
            className="bg-background/90 pointer-events-none absolute max-w-36 -translate-x-1/2 -translate-y-1/2 truncate rounded px-1.5 py-0.5 text-xs font-semibold"
            style={{ left: point.left, top: point.top }}
          >
            {name}
          </span>
        )
      }) : null}

      {/* Reveal wall measurements with the editing tools so room names stay legible. */}
      {scale > 0 && labelsInteractive
        ? resolved.filter((wall) => !previewWallIds.has(wall.id)).map((wall) => {
            const mid = toScreen(
              (wall.start.x + wall.end.x) / 2,
              (wall.start.y + wall.end.y) / 2,
            )
            // Leave the actual line free to grab, including its midpoint.
            if (tool === 'resize') {
              const vertical = Math.abs(wall.end.y - wall.start.y) > Math.abs(wall.end.x - wall.start.x)
              const gap = wall.id === activeWallId ? 56 : 40
              if (vertical) mid.left += mid.left > width / 2 ? -gap : gap
              else mid.top += (mid.top > heightPx / 2 ? -1 : 1) * (wall.id === activeWallId ? 34 : 22)
            }
            const changing = shift?.moves?.some(p => p.id === wall.startNodeId || p.id === wall.endNodeId)
              || (nodeDrag && (nodeDrag.id === wall.startNodeId || nodeDrag.id === wall.endNodeId))
            if (editingWallId === wall.id) {
              return (
                <input
                  key={`len-${wall.id}`}
                  autoFocus
                  type="number"
                  step="any"
                  min={0.5}
                  aria-label="Wall length in feet"
                  className="border-input bg-background absolute z-20 w-16 -translate-x-1/2 -translate-y-1/2 rounded border px-1 py-0.5 text-center text-xs tabular-nums"
                  style={{ left: mid.left, top: mid.top }}
                  value={lengthDraft}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                  onChange={(event) => setLengthDraft(event.target.value)}
                  onBlur={() => setEditingWallId(null)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setEditingWallId(null)
                      return
                    }
                    if (event.key !== 'Enter') return
                    const point = endPointForLength(wall, Number(lengthDraft))
                    if (point) {
                      onSetWallLength?.(wall.id, wall.endNodeId, point.x, point.y)
                    }
                    setEditingWallId(null)
                  }}
                />
              )
            }

            return (
              <button
                key={`len-${wall.id}`}
                type="button"
                title={
                  tool === 'corner'
                    ? 'Drag a corner to reshape this wall'
                    : tool === 'attach'
                      ? 'Attach a room to this wall'
                      : 'Tap to type an exact length'
                }
                aria-hidden={!labelsInteractive || (tool === 'attach' && wall.isPartialHeight)}
                aria-label={`Wall ${wall.lengthFt} feet`}
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded px-1 tabular-nums ${
                  tool === 'resize'
                    ? 'whitespace-nowrap py-0.5 text-xs font-medium text-white ' + (changing || wall.id === activeWallId ? 'bg-sky-700' : 'bg-slate-800')
                    : 'bg-background/90 text-muted-foreground hover:text-foreground text-[10px] underline decoration-dotted'
                }`}
                style={{ left: mid.left, top: mid.top }}
                tabIndex={labelsInteractive && !(tool === 'attach' && wall.isPartialHeight) ? 0 : -1}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  if (!labelsInteractive) return
                  if (tool === 'attach') {
                    if (event.detail === 0 && !wall.isPartialHeight) {
                      event.stopPropagation()
                      onAttachWall?.(wall.id, wall.lengthFt / 2)
                    }
                    return
                  }
                  event.stopPropagation()
                  if (tool === 'corner') return
                  setLengthDraft(String(wall.lengthFt))
                  setEditingWallId(wall.id)
                }}
              >
                {formatFeetInches(wall.lengthFt)}
              </button>
            )
          })
        : null}

      {/* Doors, always on their wall. */}
      {scale > 0
        ? openings.map((opening) => {
            const live =
              openingDrag?.id === opening.id
                ? { ...opening, wallId: openingDrag.wallId, offsetFt: openingDrag.offsetFt }
                : opening
            const wall = resolved.find((w) => w.id === live.wallId)
            if (!wall || previewWallIds.has(wall.id)) return null
            const pos = openingPosition(wall, live)
            if (!pos) return null
            const screen = toScreen(pos.x, pos.y)
            const isWindow = opening.kind === 'window'
            const selected = selectedOpeningId === opening.id
            return (
              <button
                key={opening.id}
                type="button"
                title={`${opening.kind} · ${opening.widthFt}′ — drag to move, tap to select`}
                aria-label={`${opening.kind} on wall`}
                className={`absolute rounded-sm ${
                  isWindow ? 'h-1.5 bg-cyan-400' : 'h-2.5 bg-amber-500'
                } ${
                  selected ? 'ring-2 ring-slate-900 dark:ring-white' : ''
                } ${tool === 'door' ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'}`}
                style={{
                  left: screen.left,
                  top: screen.top,
                  width: Math.max(6, opening.widthFt * scale * zoom),
                  transform: `translateY(-50%) rotate(${pos.angleDeg}deg)`,
                  transformOrigin: '0 50%',
                }}
                onPointerDown={(event) => {
                  if (tool !== 'door') return
                  event.stopPropagation()
                  try {
                    event.currentTarget.setPointerCapture(event.pointerId)
                  } catch {
                    // Capture is a nicety. It must never throw its way out of
                    // here — that would abandon the tap before it registers,
                    // and the door would answer to nothing at all.
                  }
                  const rect = event.currentTarget.parentElement?.getBoundingClientRect()
                  let grabFt = opening.widthFt / 2
                  if (rect) {
                    const { xFt, yFt } = toPlan(event.clientX, event.clientY, rect)
                    const hit = wallNear(resolved, xFt, yFt, 3)
                    if (hit && hit.wall.id === opening.wallId) {
                      grabFt = Math.max(
                        0,
                        Math.min(opening.widthFt, hit.offsetFt - opening.offsetFt),
                      )
                    }
                  }
                  setOpeningDrag({
                    id: opening.id,
                    wallId: opening.wallId,
                    offsetFt: opening.offsetFt,
                    grabFt,
                    downX: event.clientX,
                    downY: event.clientY,
                    moved: false,
                  })
                }}
                onPointerMove={(event) => {
                  if (openingDrag?.id !== opening.id) return
                  // A tap is a tap until the finger has actually travelled. Six
                  // pixels is past the wobble of a touch but well short of a
                  // deliberate drag.
                  const travel = Math.hypot(
                    event.clientX - openingDrag.downX,
                    event.clientY - openingDrag.downY,
                  )
                  if (!openingDrag.moved && travel < TAP_SLOP_PX) return
                  const rect = event.currentTarget.parentElement?.getBoundingClientRect()
                  if (!rect) return
                  const { xFt, yFt } = toPlan(event.clientX, event.clientY, rect)
                  // Snap onto whichever wall is nearest, so a door can be moved
                  // from one wall to another, not just slid along its own.
                  const hit = wallNear(resolved, xFt, yFt, 3)
                  if (!hit) return
                  setOpeningDrag({
                    ...openingDrag,
                    moved: true,
                    wallId: hit.wall.id,
                    offsetFt: clampOpeningOffset(
                      hit.wall.lengthFt,
                      opening.widthFt,
                      hit.offsetFt - openingDrag.grabFt,
                    ),
                  })
                }}
                onClick={(event) => {
                  // The container places a door on click. Without this, every
                  // tap on an existing door dropped another one on top of it,
                  // and the pile made deleting look like it did nothing.
                  event.stopPropagation()
                }}
                onPointerUp={(event) => {
                  if (openingDrag?.id !== opening.id) return
                  try {
                    event.currentTarget.releasePointerCapture(event.pointerId)
                  } catch {
                    // Already released; the drag still ends normally.
                  }
                  if (openingDrag.moved) {
                    onMoveOpening?.(opening.id, openingDrag.wallId, openingDrag.offsetFt)
                  } else {
                    onSelectOpening?.(selected ? null : opening.id)
                  }
                  setOpeningDrag(null)
                }}
              />
            )
          })
        : null}

      {/*
        Delete sits on the door itself. The toolbar button needs you to notice
        it somewhere else on the screen, and on a phone that is the difference
        between deleting a door and giving up on it.
      */}
      {(() => {
        if (scale <= 0 || tool !== 'door' || !selectedOpeningId) return null
        const opening = openings.find((o) => o.id === selectedOpeningId)
        if (!opening) return null
        const wall = resolved.find((w) => w.id === opening.wallId)
        if (!wall) return null
        const pos = openingPosition(wall, {
          ...opening,
          offsetFt: opening.offsetFt + opening.widthFt / 2,
        })
        if (!pos) return null
        const screen = toScreen(pos.x, pos.y)
        return (
          <button
            type="button"
            aria-label={`Delete this ${opening.kind}`}
            title={`Delete this ${opening.kind}`}
            className="absolute z-20 flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full border border-white bg-red-600 text-xs font-bold text-white shadow"
            style={{ left: screen.left, top: screen.top - 22 }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onDeleteOpening?.(opening.id)
              onSelectOpening?.(null)
            }}
          >
            ×
          </button>
        )
      })()}

      {mid && handle && handle !== mid && onMoveRoom && (
        <svg className="pointer-events-none absolute inset-0 size-full">
          <line x1={mid.left} y1={mid.top} x2={handle.left} y2={handle.top} strokeWidth={2} strokeDasharray="4 3" className="stroke-sky-400" />
        </svg>
      )}
      {scale > 0 && selectedWall && handle && onMoveRoom && (
        <button
          type="button"
          aria-label="Drag wall in or out"
          className="absolute z-20 grid size-10 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-full border-2 border-white bg-sky-700 text-white shadow"
          style={handle}
          onClick={event => event.stopPropagation()}
          onPointerDown={event => {
            event.stopPropagation()
            try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional. */ }
            setShift({ wall: selectedWall, down: fingerAt(event), offset: 0 })
          }}
          onPointerMove={moveShift}
          onPointerUp={finishShift}
          onPointerCancel={() => setShift(null)}
        >
          <MoveVertical className="size-5" style={{ transform: 'rotate(' + Math.atan2(selectedWall.end.y - selectedWall.start.y, selectedWall.end.x - selectedWall.start.x) + 'rad)' }} />
        </button>
      )}

      {(tool === 'corner' || selectedWall) && cornerDegrees != null && (
        <span className="pointer-events-none absolute top-2 left-1/2 z-20 -translate-x-1/2 rounded bg-sky-700 px-3 py-1.5 text-sm font-medium text-white tabular-nums">
          {cornerDegrees}°
        </span>
      )}
      {scale > 0 && (tool === 'corner' || selectedWall)
        ? liveNodes.filter(node => !selectedWall || selectedWall.startNodeId === node.id || selectedWall.endNodeId === node.id).map((node) => {
            const screen = toScreen(node.x, node.y)
            return (
              <button
                key={node.id}
                type="button"
                aria-label="Corner"
                className="absolute z-10 h-6 w-6 after:absolute after:-inset-2 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-white bg-slate-700 shadow active:cursor-grabbing dark:bg-slate-200"
                style={{ left: screen.left, top: screen.top }}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Optional in embedded browsers. */ }
                  cornerDown.current = {x:event.clientX, y:event.clientY}
                  setNodeDrag({ id: node.id, x: node.x, y: node.y })
                }}
                onPointerCancel={() => setNodeDrag(null)}
                onPointerMove={(event) => {
                  if (nodeDrag?.id !== node.id) return
                  event.stopPropagation()
                  const down = cornerDown.current
                  if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < TAP_SLOP_PX) {
                    setNodeDrag(nodes.find(n => n.id === node.id) ?? null)
                    setAim(null)
                    return
                  }
                  const finger = fingerAt(event)
                  const attached = walls.filter(w => w.startNodeId === node.id || w.endNodeId === node.id)
                  const rooms = new Set(attached.map(w => w.areaId).filter(Boolean))
                  const excluded = new Set(walls.filter(w => attached.includes(w) || (w.areaId && rooms.has(w.areaId)))
                    .flatMap(w => [w.startNodeId, w.endNodeId]))
                  const target = findNodeNear(nodes.filter(n => !excluded.has(n.id)), finger.x, finger.y, cornerReach(event.pointerType))
                  const fixed = resolved.filter(w => w.startNodeId !== node.id && w.endNodeId !== node.id)
                  const wallHit = !target && !rooms.size && wallNear(fixed, finger.x, finger.y, snapReach(event.pointerType))
                  const point = target || (wallHit ? drawPoint([], fixed, finger.x, finger.y, snapReach(event.pointerType))
                    : { x: roundFeet(snapToGrid(finger.x, 1 / 12)), y: roundFeet(snapToGrid(finger.y, 1 / 12)) })
                  setNodeDrag({ id: node.id, x: point.x, y: point.y, joinTo: !rooms.size ? target?.id : undefined })
                  setAim({ finger, point, activeWall: selectedWallId ?? attached[0]?.id, snap: target ? 'corner' : wallHit ? 'wall' : undefined })
                }}
                onClick={event => event.stopPropagation()}
                onPointerUp={(event) => {
                  event.stopPropagation()
                  if (nodeDrag?.id !== node.id) return
                  if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
                  const original = nodes.find(n => n.id === node.id)
                  if (original && (original.x !== nodeDrag.x || original.y !== nodeDrag.y)) {
                    if (nodeDrag.joinTo && onPlanEdit) onPlanEdit({ type: 'move', moves: [nodeDrag] })
                    else onMoveNode?.(node.id, nodeDrag.x, nodeDrag.y)
                  }
                  setNodeDrag(null)
                }}
              />
            )
          })
        : null}

      {scale > 0 && pinEditor && selectedPinId ? (
        (() => {
          const pin = pins.find((p) => p.id === selectedPinId)
          if (!pin || pin.removed || pin.xFt == null || pin.yFt == null) return null
          const screen = toScreen(pin.xFt, pin.yFt)
          // Leave the lower half of a phone free for its numeric keyboard.
          const top = pin.kind === 'reading'
            ? Math.max(8, Math.min(screen.top - 170, heightPx / 2 - 180))
            : Math.max(8, Math.min(screen.top - 8, heightPx - 320))
          return (
            <div
              data-pin-editor
              className="absolute z-20 max-w-[calc(100%-1rem)] touch-pan-y overflow-y-auto overscroll-contain"
              style={{
                width: 'var(--pin-width, 256px)',
                left: `clamp(8px, ${screen.left + 16}px, 100% - var(--pin-width, 256px) - 8px)`,
                top,
                maxHeight: `calc(100% - ${top + 8}px)`,
              }}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {pinEditor}
            </div>
          )
        })()
      ) : null}

      {scale > 0
        ? pins
            .filter((pin) => pin.xFt != null && pin.yFt != null && !pin.removed)
            .map((pin) => {
              const screen = toScreen(pin.xFt ?? 0, pin.yFt ?? 0)
              const inactive = !pinsActive || placing || (readingMode && pin.kind === 'equipment')
              const draggable = pin.kind === 'equipment' && Boolean(onMovePin) && !readingMode
              return (
                <button
                  key={pin.id}
                  type="button"
                  title={draggable ? `${pin.label} — drag to move it` : pin.label}
                  aria-label={pin.label}
                  disabled={Boolean(inactive) || (draggable && positionSaving)}
                  {...(draggable
                    ? equipmentDrag.handlers(pin)
                    : { onPointerDown: (event: React.PointerEvent) => event.stopPropagation() })}
                  onClick={event => {
                    event.stopPropagation()
                    onPinClick?.(pin)
                  }}
                  className={`absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center border-2 font-bold text-white shadow ${
                    pin.shape === 'box'
                      ? 'size-[2.1rem] rounded-md text-xs after:absolute after:size-12'
                      : 'h-6 min-w-6 rounded-full px-1 text-[10px]'
                  } ${
                    selectedPinId === pin.id
                      ? 'border-slate-900 ring-2 ring-slate-900/40'
                      : 'border-white'
                  } ${
                    pin.kind === 'equipment'
                      ? `bg-sky-600 ${draggable ? 'cursor-grab active:cursor-grabbing' : ''}`
                      : BAND_PIN_CLASS[pin.band ?? 'unknown']
                  } ${inactive ? 'pointer-events-none' : ''} ${readingMode && pin.kind === 'equipment' ? 'opacity-40' : ''}`}
                  style={{ left: screen.left, top: screen.top, opacity: equipmentDrag.preview?.pin.id === pin.id ? 0 : undefined }}
                >
                  {pin.kind === 'equipment' ? (pin.glyph ?? '◈') : (pin.value ?? '?')}
                </button>
              )
            })
        : null}

      {airControls && (
        <div className="absolute top-2 right-2 z-30 max-h-[calc(100%-1rem)] max-w-[calc(100%-1rem)] touch-pan-y overflow-y-auto overscroll-contain"
          onPointerDown={event => event.stopPropagation()}
          onPointerUp={event => event.stopPropagation()}
          onClick={event => event.stopPropagation()}>
          {airControls}
        </div>
      )}

      {!controlsPanel && zoomControls}
      {!selectedWall && offMap.length > 0 && (
        <OffMapEquipment
          key={visitId}
          pins={offMap}
          selected={placing?.id}
          onSelect={id => setSelectedUnit(id ? { id, visitId } : null)}
          handlers={equipmentDrag.handlers}
          disabled={positionSaving || Boolean(saving)}
        />
      )}
      {equipmentDrag.preview && <EquipmentPreview {...equipmentDrag.preview} />}
      {placing && (
        <span role="status" className="pointer-events-none absolute bottom-1 left-1 max-w-[65%] rounded bg-sky-700 px-2 py-1 text-xs text-white">
          Tap the map to position {placing.label.toLowerCase()}. Tap the icon again to cancel.
        </span>
      )}
      {walls.length === 0 && !draft && !offMap.length && (tool === 'wall' || !Object.keys(roomNames ?? {}).length) ? (
        <p className="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm">
          {tool === 'wall'
            ? 'Drag anywhere here to draw your first wall.'
            : 'Use Add first room to put a room on the map.'}
        </p>
      ) : null}
    </div>
    </>
  )
}
