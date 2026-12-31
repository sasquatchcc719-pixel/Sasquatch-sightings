'use client'

import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  insetCorners,
  insetFromDrag,
  insetPreview,
} from '@/lib/ops/restoration-inset'
import type { PlanAction } from '@/lib/ops/restoration-plan-edits'
import type { MappedCloset, Point } from '@/lib/ops/restoration-plan-geometry'
import {
  formatFeetInches,
  TAP_SLOP_PX,
  type PlanNode,
  type PlanWall,
  type WallOpening,
} from '@/lib/ops/restoration-walls'

type Props = {
  active: boolean
  version?: string
  nodes: PlanNode[]
  walls: PlanWall[]
  openings: WallOpening[]
  closets: MappedCloset[]
  roomNames?: Record<string, string>
  pixelsPerFt: number
  toScreen: (x: number, y: number) => { left: number; top: number }
  saving?: boolean
  onPlanEdit?: (action: PlanAction) => void
  onCancelInset?: () => void
}
type Draft = { nodeId: string; width: string; depth: string; version?: string }

// The fields sit above the canvas and the handles inside it. Neither writes
// to the job until the user saves this single edit.
export function useInsetCorner({
  active,
  version,
  nodes,
  walls,
  openings,
  closets,
  roomNames,
  pixelsPerFt,
  toScreen,
  saving,
  onPlanEdit,
  onCancelInset,
}: Props) {
  const [room, setRoom] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const drag = useRef<{
    id: number
    x: number
    y: number
    w: number
    d: number
    prior: Draft | null
    moved: boolean
  } | null>(null)
  const choices = useMemo(() => {
    if (!active) return []
    const ids = new Set(walls.map((w) => w.areaId))
    return [...new Set([...Object.keys(roomNames ?? {}), ...ids])].flatMap(
      (id) => {
        if (!id || !ids.has(id)) return []
        const corners = insetCorners(nodes, walls, id)
        return corners.length
          ? [{ id, name: roomNames?.[id] || 'Room', corners }]
          : []
      },
    )
  }, [active, nodes, walls, roomNames])
  const selected = choices.find((r) => r.id === room) ?? choices[0]
  const corner = selected?.corners.find((c) => c.origin.id === draft?.nodeId)
  if (draft && (!corner || draft.version !== version)) setDraft(null)
  if (!active) return null

  const widthFt = Number(draft?.width),
    depthFt = Number(draft?.depth)
  let preview: ReturnType<typeof insetPreview> | undefined
  let error: string | undefined
  if (corner) {
    try {
      preview = insetPreview(
        corner,
        widthFt,
        depthFt,
        openings,
        closets.filter((c) => c.areaId === selected.id),
      )
    } catch (e) {
      error = e instanceof Error ? e.message : 'Check the dimensions.'
    }
  }
  const controls = (
    <fieldset
      disabled={saving}
      aria-label="Inset corner"
      className="mb-1 max-h-[38dvh] min-w-0 shrink-0 space-y-1.5 overflow-y-auto rounded-lg border border-sky-500/40 bg-sky-500/5 p-2 sm:grid sm:grid-cols-2 sm:items-end sm:space-y-0 sm:gap-x-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        {selected ? (
          <select
            aria-label="Room to inset"
            className="border-input bg-background h-9 min-w-0 flex-1 basis-28 rounded-md border px-1 text-base sm:text-sm"
            value={selected.id}
            onChange={(e) => {
              setRoom(e.target.value)
              setDraft(null)
            }}
          >
            {choices.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="flex-1 text-sm">
            No closed room with an outside corner.
          </span>
        )}
        <div className="flex gap-1">
          {selected && (
            <Button
              type="button"
              size="sm"
              className="h-9 px-2"
              disabled={!preview || !corner || !onPlanEdit}
              onClick={() =>
                corner &&
                onPlanEdit?.({
                  type: 'inset',
                  areaId: selected.id,
                  nodeId: corner.origin.id,
                  widthFt,
                  depthFt,
                })
              }
            >
              Save inset
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 px-2"
            onClick={onCancelInset}
          >
            Cancel
          </Button>
        </div>
      </div>
      {selected && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {(['width', 'depth'] as const).map((key) => (
              <label key={key} className="text-xs font-medium">
                {key === 'width' ? 'Width (ft)' : 'Depth (ft)'}
                <Input
                  type="number"
                  min={0.5}
                  step={0.01}
                  inputMode="decimal"
                  className="h-9 text-base"
                  disabled={!corner}
                  value={draft?.[key] ?? ''}
                  onChange={(e) =>
                    draft && setDraft({ ...draft, [key]: e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          <p
            className={`min-h-8 text-xs sm:col-span-2 sm:mt-1 sm:grid sm:min-h-4 sm:grid-cols-2 sm:gap-x-3 ${error ? 'text-destructive' : ''}`}
            role={error ? 'alert' : undefined}
          >
            {error ??
              (preview && corner ? (
                <>
                  <span className="grid grid-cols-2 gap-2 font-medium text-sky-700 tabular-nums sm:col-start-2 sm:row-start-1 dark:text-sky-300">
                    <span>
                      {formatFeetInches(corner.width.length - widthFt)} of wall
                      left
                    </span>
                    <span>
                      {formatFeetInches(corner.depth.length - depthFt)} of wall
                      left
                    </span>
                  </span>
                  <span className="sm:col-start-1 sm:row-start-1">
                    {preview.measured.floor_sqft} SF remaining · Affected measurements kept
                  </span>
                </>
              ) : (
                'Drag a blue corner inward or tap to set its size.'
              ))}
          </p>
        </>
      )}
    </fieldset>
  )
  const xy = (p: Point) => toScreen(p.x, p.y)
  // Label the visible runs, not the individual records split by straight
  // pivots. Keep the original outline when there is no valid preview.
  const outline =
    selected?.corners[0].loop
      .filter((p, i, loop) => {
        const a = loop[(i + loop.length - 1) % loop.length]
        const b = loop[(i + 1) % loop.length]
        const dx = b.x - a.x,
          dy = b.y - a.y
        return (
          Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) >
          0.01 * Math.hypot(dx, dy)
        )
      })
      .flatMap<Point>((p) => {
        if (!preview || !corner || p.id !== corner.origin.id) return [p]
        const path = [preview.a, preview.inside, preview.b]
        return corner.widthFirst ? path : path.reverse()
      }) ?? []
  const points = (...ps: Point[]) =>
    ps
      .map((p) => {
        const { left, top } = xy(p)
        return left + ',' + top
      })
      .join(' ')
  const layer =
    selected && pixelsPerFt > 0 ? (
      <>
        {preview && corner && (
          <svg
            aria-label="Inset preview"
            className="pointer-events-none absolute inset-0 size-full"
          >
            <polygon
              points={points(
                corner.origin,
                preview.a,
                preview.inside,
                preview.b,
              )}
              className="fill-amber-400/15"
            />
            <polyline
              points={points(preview.a, corner.origin, preview.b)}
              className="stroke-amber-500"
              fill="none"
              strokeWidth={2}
              strokeDasharray="5 4"
            />
            <polyline
              points={points(
                corner.width.end,
                preview.a,
                preview.inside,
                preview.b,
                corner.depth.end,
              )}
              className="stroke-slate-700 dark:stroke-slate-300"
              strokeWidth={7}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <polyline
              points={points(preview.a, preview.inside, preview.b)}
              className="stroke-sky-500"
              strokeWidth={7}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </svg>
        )}
        {outline.map((a, i) => {
          const b = outline[(i + 1) % outline.length]
          const dx = b.x - a.x,
            dy = b.y - a.y
          const length = Math.hypot(dx, dy)
          const label = formatFeetInches(length)
          const cut = a === preview?.inside || b === preview?.inside
          const position = toScreen((a.x + b.x) / 2, (a.y + b.y) / 2)
          // Move short labels beside the wall so handles can't cover them.
          if (Math.abs(dx) > Math.abs(dy)) {
            if (length * pixelsPerFt < 78)
              position.top += corner && corner.depth.y < 0 ? 26 : -26
          } else if (length * pixelsPerFt < 56) {
            position.left += corner && corner.width.x < 0 ? -42 : 42
          }
          return (
            <span
              key={i}
              role="img"
              aria-label={(cut ? 'Inset' : 'Wall') + ' length ' + label}
              className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap text-white tabular-nums shadow ${cut ? 'bg-sky-700' : 'bg-slate-800'}`}
              style={position}
            >
              {label}
            </span>
          )
        })}
        {selected.corners.map((c, i) => {
          const current = c === corner && preview
          const screen = xy(current ? current.inside : c.origin)
          function update(e: PointerEvent<HTMLButtonElement>) {
            const start = drag.current
            if (!start || start.id !== e.pointerId) return
            const dx = e.clientX - start.x,
              dy = e.clientY - start.y
            if (!start.moved && Math.hypot(dx, dy) < TAP_SLOP_PX) return
            start.moved = true
            const size = insetFromDrag(
              c,
              { x: dx / pixelsPerFt, y: dy / pixelsPerFt },
              start.w,
              start.d,
            )
            setDraft({
              nodeId: c.origin.id,
              width: String(size.widthFt),
              depth: String(size.depthFt),
              version,
            })
          }
          function cancel(e: PointerEvent<HTMLButtonElement>) {
            if (drag.current?.id !== e.pointerId) return
            setDraft(drag.current.prior)
            drag.current = null
          }
          return (
            <button
              key={c.origin.id}
              type="button"
              aria-label={'Inset corner of ' + selected.name + ' ' + (i + 1)}
              aria-pressed={c === corner}
              className="absolute z-10 grid size-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none place-items-center active:cursor-grabbing"
              style={screen}
              onPointerDown={(e) => {
                e.stopPropagation()
                if (e.button !== 0 || drag.current) return
                drag.current = {
                  id: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  w: current ? widthFt : 0,
                  d: current ? depthFt : 0,
                  prior: draft,
                  moved: false,
                }
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  /* Tap still works. */
                }
              }}
              onPointerMove={update}
              onPointerCancel={cancel}
              onLostPointerCapture={cancel}
              onPointerUp={(e) => {
                if (drag.current?.id === e.pointerId) {
                  update(e)
                  drag.current = null
                }
              }}
              onClick={(e) => {
                e.stopPropagation()
                if (c === corner) return
                const size = insetFromDrag(c, { x: 0, y: 0 }, 3, 3)
                setDraft({
                  nodeId: c.origin.id,
                  width: String(size.widthFt),
                  depth: String(size.depthFt),
                  version,
                })
              }}
            >
              <span
                className={`size-6 rounded-full border-2 border-white bg-sky-600 shadow ${c === corner ? 'ring-4 ring-sky-400/60' : ''}`}
              />
            </button>
          )
        })}
      </>
    ) : null
  return {
    controls,
    layer,
    trimmed:
      preview && corner
        ? [...corner.width.segments, ...corner.depth.segments].map((s) => s.id)
        : [],
  }
}
