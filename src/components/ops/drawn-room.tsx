'use client'

import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  crosses,
  drawnRooms,
  wallSections,
  type DrawnRoom,
} from '@/lib/ops/restoration-drawn-room'
import type { PlanAction } from '@/lib/ops/restoration-plan-edits'
import type { Point } from '@/lib/ops/restoration-plan-geometry'
import {
  formatFeetInches,
  type ResolvedWall,
  type PlanNode,
  type PlanWall,
} from '@/lib/ops/restoration-walls'

type Props = {
  active: boolean
  onReviewRoom?: () => void
  nodes: PlanNode[]
  walls: PlanWall[]
  roomNames?: Record<string, string>
  saving?: boolean
  onPlanEdit?: (action: PlanAction) => void
}

export function useDrawnRoom({
  active,
  onReviewRoom,
  nodes,
  walls,
  roomNames,
  saving,
  onPlanEdit,
}: Props) {
  const [ignored, setIgnored] = useState<string[]>([])
  const [selected, setSelected] = useState('')
  // A move or corner edit can close a room too. Check saved walls only,
  // so passing over a corner during a drag never offers a temporary room.
  const detect = !!onPlanEdit && (active || !!onReviewRoom)
  const rooms = useMemo(
    () => (detect ? drawnRooms(nodes, walls) : []),
    [detect, nodes, walls],
  )
  const room =
    rooms.find((r) => r.key === selected) ??
    rooms.find((r) => !ignored.includes(r.key))
  if (!rooms.length || !onPlanEdit) return null
  const dismiss = () => {
    if (room) setIgnored((old) => [...old, room.key])
    setSelected('')
  }
  if (!active) {
    if (!room || !onReviewRoom) return null
    return {
      notice: (
        <div
          className="absolute top-1.5 left-1.5 z-20 flex max-w-[calc(100%-7rem)] items-center rounded-lg border border-sky-400 bg-slate-950 text-xs text-white shadow"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="min-h-11 px-2 text-left"
            disabled={saving}
            onClick={() => {
              setSelected(room.key)
              onReviewRoom()
            }}
          >
            <span role="status" className="block">Room detected · {room.floor_sqft} SF</span>
            <span className="font-semibold text-sky-300">Name or link</span>
          </button>
          <button
            type="button"
            aria-label="Dismiss room suggestion"
            className="grid size-11 shrink-0 place-items-center border-l border-sky-400/40"
            disabled={saving}
            onClick={dismiss}
          >
            <X className="size-4" />
          </button>
        </div>
      ),
    }
  }
  const offMap = Object.entries(roomNames ?? {}).filter(
    ([id]) => !walls.some((w) => w.areaId === id),
  )
  return {
    room,
    controls: room ? (
      <fieldset
        aria-label="Closed outline"
        disabled={saving}
        className="mb-1 max-h-[38dvh] shrink-0 space-y-2 overflow-y-auto rounded-lg border border-sky-500/40 bg-sky-500/5 p-2 text-xs"
      >
        <div className="flex items-center justify-between gap-2 font-medium">
          {rooms.length > 1 ? (
            <select
              aria-label="Choose outline"
              className="bg-background min-w-0 rounded border p-1.5"
              value={room.key}
              onChange={(e) => setSelected(e.target.value)}
            >
              {rooms.map((r, i) => (
                <option key={r.key} value={r.key}>
                  Outline {i + 1}
                </option>
              ))}
            </select>
          ) : (
            <span role="status">Room detected</span>
          )}
          <span className="tabular-nums">
            {room.floor_sqft} SF · {room.plan_perimeter_ft} LF
          </span>
        </div>
        <RoomChoice
          key={room.key}
          room={room}
          offMap={offMap}
          save={onPlanEdit}
          dismiss={dismiss}
        />
      </fieldset>
    ) : (
      <Button
        size="sm"
        type="button"
        variant="outline"
        className="mb-1 shrink-0"
        disabled={saving}
        onClick={() => setIgnored([])}
      >
        Use closed outline ({rooms.length})
      </Button>
    ),
  }
}

function RoomChoice({
  room,
  offMap,
  save,
  dismiss,
}: {
  room: DrawnRoom
  offMap: [string, string][]
  save: (action: PlanAction) => void
  dismiss: () => void
}) {
  const [link, setLink] = useState(false)
  const [target, setTarget] = useState('')
  const [name, setName] = useState('')
  const [ceiling, setCeiling] = useState('8')
  const height = Number(ceiling)
  const valid = link
    ? offMap.some(([id]) => id === target)
    : !!name.trim() && height >= 0.1 && height <= 1000
  return (
    <>
      {offMap.length > 0 && (
        <div className="grid grid-cols-2 gap-1">
          <Button
            type="button"
            size="sm"
            variant={link ? 'outline' : 'default'}
            aria-pressed={!link}
            onClick={() => setLink(false)}
          >
            New room
          </Button>
          <Button
            type="button"
            size="sm"
            variant={link ? 'default' : 'outline'}
            aria-pressed={link}
            onClick={() => setLink(true)}
          >
            Link existing
          </Button>
        </div>
      )}
      {link ? (
        <>
          <select
            aria-label="Off-map room"
            className="bg-background h-9 w-full rounded border px-1 text-base"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            <option value="">Select an off-map room</option>
            {offMap.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <p>Linked invoice quantities will update. Affected measurements stay as entered.</p>
        </>
      ) : (
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <label>
            Room name
            <Input
              value={name}
              maxLength={200}
              placeholder="Bathroom"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Ceiling (ft)
            <Input
              type="number"
              inputMode="decimal"
              min={0.1}
              max={1000}
              step="any"
              value={ceiling}
              onChange={(e) => setCeiling(e.target.value)}
            />
          </label>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-10"
          onClick={dismiss}
        >
          Keep as walls
        </Button>
        <Button
          type="button"
          size="sm"
          className="h-10"
          disabled={!valid}
          onClick={() =>
            save({
              type: 'finishRoom',
              outlineKey: room.key,
              areaId: link ? target : crypto.randomUUID(),
              newRoom: link
                ? undefined
                : { name: name.trim(), ceilingFt: height },
            })
          }
        >
          {link ? 'Link room' : 'Create room'}
        </Button>
      </div>
    </>
  )
}

// Short jogs can put several dimensions under one thumb. Place labels
// against the longest clear space available and lead displaced ones back
// to the midpoint. Nothing here intercepts pointer events.
export function WallMeasurements({
  walls,
  draft,
  width,
  height,
  toScreen,
}: {
  walls: ResolvedWall[]
  draft: { x1: number; y1: number; x2: number; y2: number } | null
  width: number
  height: number
  toScreen: (x: number, y: number) => { left: number; top: number }
}) {
  const extra = draft
    ? [
        { x: draft.x1, y: draft.y1 },
        { x: draft.x2, y: draft.y2 },
      ]
    : []
  const sections = wallSections(walls, extra)
  const crossing =
    draft &&
    walls.some(
      (w) => !w.isPartialHeight && crosses(extra[0], extra[1], w.start, w.end),
    )
  const used = new Set<string>()
  const labels: {
    x: number
    y: number
    left: number
    top: number
    half: number
    label: string
    active: boolean
  }[] = []
  const place = (start: Point, end: Point, active: boolean) => {
    const id = [start.x + ',' + start.y, end.x + ',' + end.y].sort().join(';')
    if (used.has(id)) return
    used.add(id)
    const dist = Math.hypot(end.x - start.x, end.y - start.y)
    if (dist < 0.08) return
    const { left, top } = toScreen((start.x + end.x) / 2, (start.y + end.y) / 2)
    if (left < 0 || left > width || top < 0 || top > height) return
    const label = formatFeetInches(dist)
    const half = Math.ceil(6 + label.length * 3.6)
    const vertical = Math.abs(end.y - start.y) > Math.abs(end.x - start.x)
    let x = left,
      y = top
    const offsets = [[0, 0]]
    for (let step = 1; step <= 4; step++) {
      const axis = [(half + 9) * step, 0],
        normal = [0, 22 * step]
      for (const [dx, dy] of vertical ? [axis, normal] : [normal, axis])
        offsets.push([-dx, -dy], [dx, dy])
    }
    for (const [dx, dy] of offsets) {
      x = Math.min(width - half - 2, Math.max(half + 2, left + dx))
      y = Math.min(height - 12, Math.max(12, top + dy))
      if (
        !labels.some(
          (b) =>
            Math.abs(b.x - x) < half + b.half + 2 && Math.abs(b.y - y) < 22,
        )
      )
        break
    }
    labels.push({ x, y, left, top, half, label, active })
  }
  if (draft) place(extra[0], extra[1], true)
  for (const { start, end, wall } of sections)
    place(
      start,
      end,
      Math.hypot(end.x - start.x, end.y - start.y) < wall.lengthFt - 0.02,
    )
  return (
    <>
      {crossing && (
        <span
          role="status"
          className="pointer-events-none absolute inset-x-2 top-2 z-20 rounded bg-amber-100 p-2 text-center text-xs font-medium text-amber-950"
        >
          Crossing walls won’t join. End this line on the wall to close a room.
        </span>
      )}
      <svg
        className="pointer-events-none absolute inset-0 z-10 size-full"
        aria-label="Wall measurements"
      >
        {labels.map(({ x, y, left, top }, i) =>
          x !== left || y !== top ? (
            <line
              key={i}
              x1={x}
              y1={y}
              x2={left}
              y2={top}
              className="stroke-sky-500"
              strokeWidth={1.5}
            />
          ) : null,
        )}
        {labels.map(({ x, y, half, label, active }, i) => (
          <g
            key={i}
            transform={`translate(${x},${y})`}
            aria-label={'Wall length ' + label}
          >
            <rect
              x={-half}
              y={-10}
              width={half * 2}
              height={20}
              rx={4}
              className={active ? 'fill-sky-700' : 'fill-slate-800'}
            />
            <text
              textAnchor="middle"
              y={4}
              className="fill-white text-xs font-medium tabular-nums"
            >
              {label}
            </text>
          </g>
        ))}
      </svg>
    </>
  )
}
