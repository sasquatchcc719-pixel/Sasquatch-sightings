'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { ChevronDown } from 'lucide-react'
import {
  roomLabel,
  roomQuantity,
  type MeasuredRoom,
} from '@/lib/ops/restoration-map-quantity'

export function MapQuantityPicker({
  label,
  rooms,
  ids,
  unit,
  onChange,
  saved = false,
  disabled = false,
}: {
  label: string
  rooms: MeasuredRoom[]
  ids: string[] | null
  unit: string | null
  onChange: (ids: string[] | null) => void
  saved?: boolean
  disabled?: boolean
}) {
  const [draft, setDraft] = useState<string[] | null>(null)
  if (!rooms.length) return null
  const selection = saved ? (draft ?? []) : (ids ?? [])
  return (
    <div className="basis-full text-xs">
      <button
        type="button"
        disabled={disabled}
        aria-expanded={draft !== null}
        aria-label={`Rooms for ${label}, ${roomLabel(rooms, ids)}`}
        className="flex items-center gap-1 py-1 text-left font-medium text-sky-700 dark:text-sky-300"
        onClick={() => setDraft(draft ? null : (ids ?? []))}
      >
        {roomLabel(rooms, ids)}
        {!ids ? ' · Choose rooms' : ''}{' '}
        <ChevronDown className="size-3 shrink-0" />
      </button>
      {draft && (
        <div className="bg-muted/40 mt-1 rounded-md border p-2">
          <p className="text-muted-foreground">
            Selected rooms follow map edits. Type a quantity to keep it fixed.
          </p>
          {rooms.map((room) => (
            <label key={room.id} className="flex min-h-9 items-center gap-2">
              <input
                type="checkbox"
                checked={selection.includes(room.id)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...selection, room.id]
                    : selection.filter((id) => id !== room.id)
                  setDraft(next)
                  if (!saved) onChange(next)
                }}
              />
              <span className="flex-1">{room.name}</span>
              <span className="tabular-nums">
                {room.quantity} {unit}
              </span>
            </label>
          ))}
          <div className="mt-1 flex flex-wrap items-center gap-3 border-t pt-2">
            <button
              type="button"
              className="rounded-md bg-sky-700 px-3 py-2 text-white disabled:opacity-50"
              disabled={!roomQuantity(rooms, selection)}
              onClick={() => {
                if (saved) onChange(selection)
                setDraft(null)
              }}
            >
              {saved ? 'Use' : 'Done ·'} {roomQuantity(rooms, selection)} {unit}
            </button>
            <button
              type="button"
              className="py-2 underline"
              onClick={() => {
                onChange(null)
                setDraft(null)
              }}
            >
              Set manually
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// A deliberately retyped number is a manual override even when it matches
// the measured quantity. A focus/blur without an edit keeps the link.
export function SavedQuantity({
  label,
  quantity,
  disabled,
  onSave,
}: {
  label: string
  quantity: number
  disabled?: boolean
  onSave: (value: number) => Promise<unknown>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <Input
      className="h-10 w-24 px-2 text-right tabular-nums"
      type="number"
      min={0}
      step="any"
      aria-label={`Quantity for ${label}`}
      disabled={disabled}
      value={draft ?? String(Number(quantity))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={async () => {
        if (draft === null) return
        const value = Number(draft)
        if (Number.isFinite(value) && value > 0) await onSave(value)
        setDraft(null)
      }}
    />
  )
}
