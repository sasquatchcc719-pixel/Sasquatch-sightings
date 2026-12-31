'use client'

import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { RoomDimensions } from '@/lib/ops/restoration-room-placement'

const billingFields = [
  ['affected_sqft', 'Affected floor area (SF)'],
  ['wall_linear_ft', 'Affected wall length (LF)'],
  ['affected_wall_ceiling_sqft', 'Wet wall or ceiling above 2 ft (SF)'],
  ['insets_offsets', 'Insets over 18 in'],
] as const

export type RoomMeasurements = {
  name: string
  ceiling_height_ft: number | null
} & Record<(typeof billingFields)[number][0], number | null>

export function RoomDimensionFields({
  dimensions,
  disabled,
  required,
  onChange,
}: {
  dimensions?: RoomDimensions | null
  disabled?: boolean
  required?: boolean
  onChange?: (field: 'lengthFt' | 'widthFt', value: string) => void
}) {
  return (
    <>
      <label className="space-y-1 text-sm">
        <span>Length (ft)</span>
        <Input
          name="lengthFt"
          type="number"
          min="0.1"
          max="1000"
          step="any"
          disabled={disabled}
          required={required}
          defaultValue={dimensions?.lengthFt}
          onChange={(event) => onChange?.('lengthFt', event.target.value)}
        />
      </label>
      <label className="space-y-1 text-sm">
        <span>Width (ft)</span>
        <Input
          name="widthFt"
          type="number"
          min="0.1"
          max="1000"
          step="any"
          disabled={disabled}
          required={required}
          defaultValue={dimensions?.widthFt}
          onChange={(event) => onChange?.('widthFt', event.target.value)}
        />
      </label>
    </>
  )
}

export function RestorationRoomEditor({
  area,
  dimensions,
  custom,
  offMap,
  onSave,
  onCancel,
  onRemove,
}: {
  area: RoomMeasurements
  dimensions: RoomDimensions | null
  custom: boolean
  offMap: boolean
  onSave: (
    fields: RoomMeasurements,
    dimensions?: RoomDimensions,
  ) => Promise<void>
  onCancel: () => void
  onRemove: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const number = (name: string) =>
      form.get(name) ? Number(form.get(name)) : null
    const name = String(form.get('name') ?? '').trim()
    const lengthFt = number('lengthFt')
    const widthFt = number('widthFt')
    if (!name || (lengthFt === null) !== (widthFt === null)) {
      setError(name ? 'Enter both length and width.' : 'Enter a room name.')
      return
    }
    await run(() =>
      onSave(
        {
          name,
          ceiling_height_ft: number('ceiling_height_ft'),
          affected_sqft: number('affected_sqft'),
          wall_linear_ft: number('wall_linear_ft'),
          affected_wall_ceiling_sqft: number('affected_wall_ceiling_sqft'),
          insets_offsets: number('insets_offsets'),
        },
        lengthFt !== null &&
          widthFt !== null &&
          (offMap || lengthFt !== dimensions?.lengthFt || widthFt !== dimensions?.widthFt)
          ? { lengthFt, widthFt }
          : undefined,
      ),
    )
  }

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not save this room.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="space-y-3 border-t p-3" onSubmit={submit}>
      <label className="block space-y-1 text-sm">
        <span>Room name</span>
        <Input
          name="name"
          maxLength={200}
          required
          defaultValue={area.name}
          disabled={busy}
        />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {!custom ? (
          <RoomDimensionFields
            dimensions={dimensions}
            disabled={busy}
            required={Boolean(dimensions)}
          />
        ) : null}
        <label className="space-y-1 text-sm">
          <span>Ceiling (ft)</span>
          <Input
            name="ceiling_height_ft"
            type="number"
            min="0.1"
            max="1000"
            step="any"
            disabled={busy}
            defaultValue={area.ceiling_height_ft ?? ''}
          />
        </label>
      </div>
      {custom ? (
        <p className="text-muted-foreground text-xs">
          Use the map tools to edit this outline.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        {billingFields.map(([name, label]) => (
          <label key={name} className="space-y-1 text-sm">
            <span>{label}</span>
            <Input
              name={name}
              type="number"
              min="0"
              step={name === 'insets_offsets' ? 1 : 'any'}
              disabled={busy}
              defaultValue={area[name] ?? ''}
            />
          </label>
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {offMap ? 'Save and draw room' : 'Save room'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-destructive ml-auto"
          disabled={busy}
          onClick={() => void run(onRemove)}
        >
          Remove room
        </Button>
      </div>
    </form>
  )
}
