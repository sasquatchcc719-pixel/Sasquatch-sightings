'use client'

import { Droplets, Fan, Wind } from 'lucide-react'
import { useRef, useState } from 'react'
import { TAP_SLOP_PX } from '@/lib/ops/restoration-walls'
import type { PlanPin } from './wall-plan'

export function OffMapEquipment({
  pins,
  selected,
  onSelect,
  onDrop,
  disabled,
}: {
  pins: PlanPin[]
  selected?: string
  onSelect: (id: string | null) => void
  onDrop: (id: string, clientX: number, clientY: number) => void
  disabled: boolean
}) {
  const start = useRef<{
    id: string
    pointer: number
    x: number
    y: number
  } | null>(null)
  const dragged = useRef(false)
  const [ghost, setGhost] = useState<{
    pin: PlanPin
    x: number
    y: number
  } | null>(null)
  // One stack per kind and room. Only its first actual placement ID moves.
  const stacks = new Map<string, PlanPin[]>()
  for (const pin of pins) {
    const key = `${pin.label}:${pin.roomName ?? ''}`
    const stack = stacks.get(key)
    if (stack) stack.push(pin)
    else stacks.set(key, [pin])
  }
  function cancel() {
    start.current = null
    setGhost(null)
  }
  return (
    <>
      <div
        role="group"
        data-equipment-tray
        aria-label="Equipment off map"
        className="absolute top-2 right-2 z-10 flex max-h-[calc(100%-1rem)] w-16 flex-col gap-2 overflow-y-auto overscroll-contain rounded-lg border border-sky-300/40 bg-white/95 p-1.5 shadow-lg sm:w-24 sm:p-2 dark:bg-slate-950/95"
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
              className="flex shrink-0 cursor-grab touch-none flex-col items-center gap-1 rounded-md border border-sky-400/30 bg-sky-500/10 px-0.5 py-2 text-[10px] font-medium text-sky-900 select-none hover:bg-sky-500/20 active:cursor-grabbing disabled:opacity-50 aria-pressed:ring-2 aria-pressed:ring-sky-400 sm:text-xs dark:text-sky-100"
              onPointerDown={(e) => {
                if (start.current || e.button !== 0) return
                dragged.current = false
                start.current = {
                  id: pin.id,
                  pointer: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                }
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  /* Tap placement still works. */
                }
              }}
              onPointerMove={(e) => {
                const down = start.current
                if (!down || down.pointer !== e.pointerId || down.id !== pin.id)
                  return
                if (
                  !dragged.current &&
                  Math.hypot(e.clientX - down.x, e.clientY - down.y) <
                    TAP_SLOP_PX
                )
                  return
                dragged.current = true
                setGhost({ pin, x: e.clientX, y: e.clientY })
              }}
              onPointerUp={(e) => {
                const down = start.current
                if (!down || down.pointer !== e.pointerId || down.id !== pin.id)
                  return
                cancel()
                if (
                  dragged.current ||
                  Math.hypot(e.clientX - down.x, e.clientY - down.y) >=
                    TAP_SLOP_PX
                ) {
                  dragged.current = true
                  onSelect(null)
                  onDrop(pin.id, e.clientX, e.clientY)
                }
              }}
              onLostPointerCapture={cancel}
              onPointerCancel={cancel}
              onClick={(e) => {
                if (e.detail && dragged.current) return
                onSelect(selected === pin.id ? null : pin.id)
              }}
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
      {ghost && (
        <span
          aria-hidden
          className={`pointer-events-none fixed z-50 grid -translate-x-1/2 -translate-y-1/2 place-items-center border-2 border-white bg-sky-600 text-xs font-bold text-white shadow-lg ${ghost.pin.shape === 'box' ? 'size-[2.1rem] rounded-md' : 'size-8 rounded-full'}`}
          style={{ left: ghost.x, top: ghost.y }}
        >
          {ghost.pin.glyph}
        </span>
      )}
    </>
  )
}
