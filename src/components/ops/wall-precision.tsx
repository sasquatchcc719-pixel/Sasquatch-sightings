'use client'

import { useState } from 'react'
import { ArrowUp, Trash2, X } from 'lucide-react'
import { roundFeet, type Point } from '@/lib/ops/restoration-plan-geometry'
import {
  formatFeetInches,
  type PlanNode,
  type ResolvedWall,
} from '@/lib/ops/restoration-walls'

export function wallNormal(wall: ResolvedWall) {
  const dx = wall.end.x - wall.start.x
  const dy = wall.end.y - wall.start.y
  const length = Math.hypot(dx, dy) || 1
  return { x: -dy / length, y: dx / length }
}

export function shiftedEnds(wall: ResolvedWall, offset: number) {
  const normal = wallNormal(wall)
  return [wall.start, wall.end].map((p, i) => ({
    id: i ? wall.endNodeId : wall.startNodeId,
    x: roundFeet(p.x + normal.x * offset),
    y: roundFeet(p.y + normal.y * offset),
  }))
}

// Resize slides each end along its own neighboring edge. An angled return
// can therefore shorten the selected wall as the room contracts.
export function resizedEnds(
  wall: ResolvedWall,
  offset: number,
  boundary: ResolvedWall[],
) {
  const normal = wallNormal(wall)
  const ends = shiftedEnds(wall, offset)
  for (const [i, end] of ends.entries()) {
    const adjacent = boundary.filter(
      (w) =>
        w.id !== wall.id &&
        w.areaId === wall.areaId &&
        (w.startNodeId === end.id || w.endNodeId === end.id),
    )
    // A loose end, T-junction or straight pivot has no unique guide.
    if (adjacent.length !== 1) continue
    const side = adjacent[0]
    const far = side.startNodeId === end.id ? side.end : side.start
    const p = i === 0 ? wall.start : wall.end
    const dx = far.x - p.x,
      dy = far.y - p.y
    const run = dx * normal.x + dy * normal.y
    if (Math.abs(run) < 0.05 * side.lengthFt || !run) continue
    const fraction = offset / run
    if ((1 - fraction) * side.lengthFt < 0.09) return null
    end.x = roundFeet(p.x + dx * fraction)
    end.y = roundFeet(p.y + dy * fraction)
  }
  // Do not let the two moving corners pass one another at a point.
  const length =
    (ends[1].x - ends[0].x) * normal.y - (ends[1].y - ends[0].y) * normal.x
  return length < 0.09 ? null : ends
}

// A slide can only meet corners on the perpendicular paths of its ends.
// Never rotate or lengthen the wall to reach a nearby, off-axis target.
export function slideTarget(
  wall: ResolvedWall,
  nodes: PlanNode[],
  travel: number,
  reach: number,
) {
  const n = wallNormal(wall)
  let hit: { offset: number; point: PlanNode; source: string } | undefined
  for (const [p, source] of [
    [wall.start, wall.startNodeId],
    [wall.end, wall.endNodeId],
  ] as const) {
    for (const point of nodes) {
      const dx = point.x - p.x,
        dy = point.y - p.y
      const offset = dx * n.x + dy * n.y
      if (
        Math.abs(dx * n.y - dy * n.x) > 0.006 ||
        Math.abs(offset) < 0.09 ||
        offset * travel <= 0
      )
        continue
      if (
        Math.abs(offset - travel) > reach ||
        (hit && Math.abs(offset - travel) >= Math.abs(hit.offset - travel))
      )
        continue
      if (
        roundFeet(p.x + n.x * offset) === point.x &&
        roundFeet(p.y + n.y * offset) === point.y
      )
        hit = { offset, point, source }
    }
  }
  return hit
}

export function WallOffset({
  wall,
  move,
  remove,
  close,
  saving,
  offset,
}: {
  wall: ResolvedWall
  move?: (feet: number) => void
  remove: () => void
  close: () => void
  saving?: boolean
  offset?: number
}) {
  const [inches, setInches] = useState('1')
  const normal = wallNormal(wall)
  const vertical = Math.abs(normal.y) >= Math.abs(normal.x)
  const sign = (vertical ? normal.y : normal.x) < 0 ? 1 : -1
  const distance = Number(inches)
  const arrow = (side: number) => {
    const direction = vertical
      ? side === sign
        ? 'up'
        : 'down'
      : side === sign
        ? 'left'
        : 'right'
    const angle = Math.atan2(normal.x * side, -normal.y * side)
    return (
      <button
        type="button"
        className="grid size-10 shrink-0 place-items-center rounded-md bg-sky-700 text-white disabled:opacity-50"
        disabled={!(distance > 0 && distance <= 12000)}
        aria-label={'Move wall ' + direction}
        onClick={() => move?.((side * distance) / 12)}
      >
        <ArrowUp
          className="size-5"
          style={{ transform: 'rotate(' + angle + 'rad)' }}
        />
      </button>
    )
  }
  return (
    <fieldset
      data-wall-offset
      disabled={saving}
      className="mb-1 min-w-0 shrink-0 rounded-lg border border-sky-500/40 p-1.5"
    >
      <div className="mb-1 flex items-center justify-between gap-1 text-xs font-medium">
        <span>{formatFeetInches(wall.lengthFt)} wall</span>
        {move && (
          <span>
            {offset == null ? (
              <>
                <span data-wall-help>Drag center or enter </span>inches
              </>
            ) : (
              'Moved ' + formatFeetInches(Math.abs(offset))
            )}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1">
        {move && (
          <>
            {arrow(sign)}
            <input
              aria-label="Wall offset in inches"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              className="bg-background h-10 w-0 min-w-0 flex-1 rounded-md border text-center text-base"
              value={inches}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setInches(e.target.value)}
            />
            {arrow(-sign)}
          </>
        )}
        <button
          type="button"
          className="ml-auto grid size-10 shrink-0 place-items-center text-red-500"
          aria-label="Delete this wall"
          onClick={remove}
        >
          <Trash2 className="size-4" />
        </button>
        <button
          type="button"
          className="grid size-10 shrink-0 place-items-center rounded-md border"
          aria-label="Done adjusting wall"
          onClick={close}
        >
          <X className="size-4" />
        </button>
      </div>
    </fieldset>
  )
}

export type Aim = {
  activeWall?: string
  point: Point
  finger: Point
  snap?: 'corner' | 'wall'
}

// Render the same live geometry around the drop point, even if a constrained
// wall has moved away from the finger. Keep the lens clear of the touch.
export function WallMagnifier({
  aim,
  walls,
  draft,
  width,
  height,
  scale,
  toScreen,
}: {
  aim: Aim
  walls: ResolvedWall[]
  draft: { x1: number; y1: number; x2: number; y2: number } | null
  width: number
  height: number
  scale: number
  toScreen: (x: number, y: number) => { left: number; top: number }
}) {
  const target = toScreen(aim.point.x, aim.point.y)
  const finger = toScreen(aim.finger.x, aim.finger.y)
  const radius = Math.min(55, width / 5, height / 4)
  const clamp = (v: number, max: number) =>
    Math.max(radius + 5, Math.min(max - radius - 5, v))
  // Slide along the top edge when space runs out. Never flip the lens
  // under the thumb or switch sides halfway through a drag.
  const left = clamp(finger.left, width)
  const top = clamp(finger.top - radius - 55, height)
  const color = aim.snap ? '#34d399' : '#38bdf8'
  const line = (a: Point, b: Point, id: string, active = false) => (
    <line
      key={id}
      x1={(a.x - aim.point.x) * scale * 2.3}
      y1={(a.y - aim.point.y) * scale * 2.3}
      x2={(b.x - aim.point.x) * scale * 2.3}
      y2={(b.y - aim.point.y) * scale * 2.3}
      stroke={active ? '#38bdf8' : '#e2e8f0'}
      strokeWidth={9}
      strokeLinecap="round"
    />
  )
  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      <div
        aria-label={aim.snap ? 'Snap to ' + aim.snap : 'Drop point'}
        className="absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] shadow-[0_0_0_2px_#0f172a]"
        style={{ ...target, borderColor: color }}
      />
      <div
        aria-label="Wall magnifier"
        className="absolute -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border-[3px] bg-slate-900 shadow-xl"
        style={{
          left,
          top,
          width: radius * 2,
          height: radius * 2,
          borderColor: color,
        }}
      >
        <svg
          className="size-full"
          viewBox={[-radius, -radius, 2 * radius, 2 * radius].join(' ')}
        >
          {walls.map((w) =>
            line(w.start, w.end, w.id, w.id === aim.activeWall),
          )}
          {draft &&
            line(
              { x: draft.x1, y: draft.y1 },
              { x: draft.x2, y: draft.y2 },
              'draft',
              true,
            )}
          <circle r="10" fill="#0f172a" stroke={color} strokeWidth="2" />
          <path d="M-6 0H6M0 -6V6" stroke={color} strokeWidth="2" />
          {aim.snap && (
            <g transform={'translate(0 ' + (radius - 19) + ')'}>
              <rect
                x="-25"
                y="-10"
                width="50"
                height="18"
                rx="6"
                fill={color}
              />
              <text
                textAnchor="middle"
                y="3"
                fill="#0f172a"
                fontSize="11"
                fontWeight="700"
              >
                {aim.snap === 'corner' ? 'Corner' : 'Wall'}
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  )
}
