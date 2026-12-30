'use client'

import { Droplets, Fan, Wind } from 'lucide-react'
import { useRef, useState, type PointerEvent, type RefObject } from 'react'
import { TAP_SLOP_PX } from '@/lib/ops/restoration-walls'
import type { PlanPin } from './wall-plan'

type DragPoint = {
  pin: PlanPin
  x: number
  y: number
  lift: number
  released?: boolean
}

// Use one target for the live preview and the saved coordinates, whether
// the unit came from the tray or was already on the plan.
export function useEquipmentDrag(
  canvas: RefObject<HTMLDivElement | null>,
  onDrop: (id: string, clientX: number, clientY: number) => void,
  saving: boolean,
  visitId?: string | null,
) {
  type Event = PointerEvent<HTMLButtonElement>
  const start = useRef<{
    pointer: number
    x: number
    y: number
    visitId?: string | null
  } | null>(null)
  const dragged = useRef(false)
  const [preview, setPreview] = useState<DragPoint | null>(null)
  if (preview?.released && !saving) setPreview(null)

  function target(pin: PlanPin, e: Event) {
    const node = canvas.current
    if (!node) return null
    const rect = node.getBoundingClientRect()
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top
    if (x < 0 || x >= rect.width || y < 0 || y >= rect.height) return null
    // Raise the unit above the fingertip. Taper the offset near the edges
    // so the first and last inches of the drawing are still reachable.
    const lift =
      e.pointerType === 'touch'
        ? Math.min(54, y * 0.7, (rect.height - y) * 0.7)
        : 0
    const blocked = (cy: number) =>
      document
        .elementFromPoint?.(e.clientX, cy)
        ?.closest('[data-equipment-tray], [data-map-zoom]')
    if (blocked(e.clientY) || (lift && blocked(e.clientY - lift))) return null
    return {
      pin,
      x: x - node.clientLeft,
      y: y - lift - node.clientTop,
      lift,
    }
  }

  function moved(e: Event) {
    const down = start.current
    if (!down || down.pointer !== e.pointerId || down.visitId !== visitId)
      return false
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) >= TAP_SLOP_PX)
      dragged.current = true
    return dragged.current
  }

  function cancel(e: Event) {
    if (
      !start.current ||
      (e.pointerId != null && start.current.pointer !== e.pointerId)
    )
      return
    start.current = null
    setPreview(null)
  }

  function handlers(pin: PlanPin) {
    return {
      onPointerDown(e: Event) {
        e.stopPropagation()
        if (start.current || e.button !== 0) return
        dragged.current = false
        start.current = {
          pointer: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          visitId,
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* Tap still works. */
        }
      },
      onPointerMove(e: Event) {
        if (moved(e)) setPreview(target(pin, e))
      },
      onPointerUp(e: Event) {
        if (start.current?.pointer !== e.pointerId) return
        const drop = moved(e) ? target(pin, e) : null
        start.current = null
        setPreview(drop ? { ...drop, released: true } : null)
        if (drop) onDrop(pin.id, e.clientX, e.clientY - drop.lift)
      },
      onLostPointerCapture: cancel,
      onPointerCancel: cancel,
      onClickCapture(e: React.MouseEvent<HTMLButtonElement>) {
        if (e.detail && dragged.current) e.stopPropagation()
      },
    }
  }

  return { handlers, preview }
}

export function EquipmentPreview({ pin, x, y, lift }: DragPoint) {
  return (
    <span
      aria-hidden
      data-equipment-preview
      className="pointer-events-none absolute z-50 grid -translate-x-1/2 -translate-y-1/2 place-items-center"
      style={{ left: x, top: y }}
    >
      {lift > 0 && (
        <span
          className="absolute top-1/2 w-0.5 bg-amber-400 shadow"
          style={{ height: lift }}
        />
      )}
      <span
        className={`relative grid place-items-center border-2 border-white bg-sky-600 text-xs font-bold text-white shadow-lg ring-2 ring-amber-400 ${pin.shape === 'box' ? 'size-[2.1rem] rounded-md' : 'size-9 rounded-full'}`}
      >
        {pin.glyph === 'AM' ? (
          <Fan className="size-6 motion-safe:animate-spin" />
        ) : (
          pin.glyph
        )}
      </span>
    </span>
  )
}

export function OffMapEquipment({
  pins,
  selected,
  onSelect,
  handlers,
  disabled,
}: {
  pins: PlanPin[]
  selected?: string
  onSelect: (id: string | null) => void
  handlers: ReturnType<typeof useEquipmentDrag>['handlers']
  disabled: boolean
}) {
  // One stack per kind and room. Only its first actual placement ID moves.
  const stacks = new Map<string, PlanPin[]>()
  for (const pin of pins) {
    const key = `${pin.label}:${pin.roomName ?? ''}`
    const stack = stacks.get(key)
    if (stack) stack.push(pin)
    else stacks.set(key, [pin])
  }
  return (
    <div
      role="group"
      data-equipment-tray
      aria-label="Equipment off map"
      className="absolute top-2 right-2 z-10 flex max-h-[calc(100%-1rem)] w-16 flex-col gap-1 overflow-y-auto overscroll-contain rounded-lg border border-sky-300/40 bg-white/95 p-1.5 shadow-lg sm:w-24 sm:gap-2 sm:p-2 dark:bg-slate-950/95"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      <span className="text-center text-[10px] font-semibold tracking-wide text-slate-600 uppercase dark:text-slate-300">
        Off map
      </span>
      {[...stacks.values()].map(([pin, ...rest]) => {
        const Icon =
          pin.shape === 'box' ? Droplets : pin.glyph === 'AS' ? Wind : Fan
        const name = [pin.label, pin.roomName, `${rest.length + 1} left`]
          .filter(Boolean)
          .join(', ')
        return (
          <button
            key={pin.id}
            type="button"
            title={`Drag ${name} onto the plan`}
            aria-label={name}
            aria-pressed={selected === pin.id}
            disabled={disabled}
            className="flex shrink-0 cursor-grab touch-none flex-col items-center gap-1 rounded-md border border-sky-400/30 bg-sky-500/10 px-0.5 py-1 text-[10px] font-medium text-sky-900 select-none hover:bg-sky-500/20 active:cursor-grabbing disabled:opacity-50 aria-pressed:ring-2 aria-pressed:ring-sky-400 sm:py-2 sm:text-xs dark:text-sky-100"
            {...handlers(pin)}
            onClick={() => onSelect(selected === pin.id ? null : pin.id)}
          >
            <span className="relative">
              <Icon
                aria-hidden
                className="size-6 text-sky-600 dark:text-sky-300"
              />
              <span className="absolute -top-1.5 -right-2.5 min-w-4 rounded-full bg-sky-600 px-1 text-[10px] leading-4 font-bold text-white">
                {rest.length + 1}
              </span>
            </span>
            <span className="leading-tight">{pin.label}</span>
            {pin.roomName && (
              <span className="w-full truncate text-[10px] opacity-80">
                {pin.roomName}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
