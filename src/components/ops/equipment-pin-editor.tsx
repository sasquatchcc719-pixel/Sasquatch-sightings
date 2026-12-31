'use client'

import { useState } from 'react'
import { Inbox, Power, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { grainsPerPound } from '@/lib/ops/restoration-psychrometry'

const ACTION_BUTTON = 'bg-sky-600 text-white hover:bg-sky-500'

export type PlacedEquipment = {
  id: string
  catalog_code: string
  placed_at: string
  removed_at: string | null
}

export type PlacementReading = {
  id: string
  role: string | null
  equipment_placement_id: string | null
  temp_f: number | null
  rh_pct: number | null
  taken_at: string
}

/** Dehumidifiers are the only equipment with air going in and coming out. */
export function isDehumidifier(catalogCode: string): boolean {
  return catalogCode.startsWith('DHM')
}

/**
 * What a piece of equipment on the plan can tell you, and be told.
 *
 * Tapping the dehu is where its readings belong — Charles is standing in front
 * of the machine with the meter, and asking him to remember which of three
 * units he just read while he walks to a form elsewhere on the page is how
 * readings end up attached to the wrong one, or not entered at all.
 *
 * Unassign changes only the visit position. Pull ends the rental.
 */
export function EquipmentPinEditor({
  equipment,
  visitLabel,
  label,
  readings,
  busy,
  roomAirGpp,
  onLogOutlet,
  onUnassign,
  onPull,
  onClose,
}: {
  equipment: PlacedEquipment
  visitLabel: string
  label: string
  readings: PlacementReading[]
  busy: boolean
  /** The room air this unit is working on, for the depression figure. */
  roomAirGpp: number | null
  onLogOutlet: (reading: {
    temp_f: number
    rh_pct: number
  }) => void | Promise<unknown>
  onUnassign?: () => Promise<boolean>
  onPull?: () => Promise<boolean>
  onClose: () => void
}) {
  const [outTemp, setOutTemp] = useState('')
  const [outRh, setOutRh] = useState('')
  const [confirmPull, setConfirmPull] = useState(false)
  const [error, setError] = useState('')

  const dehu = isDehumidifier(equipment.catalog_code)

  const outletGpp =
    Number(outTemp) && Number(outRh)
      ? grainsPerPound(Number(outTemp), Number(outRh))
      : null
  // The room air is the intake. Depression is what this unit took out of it.
  const depression =
    roomAirGpp != null && outletGpp != null
      ? Math.round((roomAirGpp - outletGpp) * 10) / 10
      : null

  const complete = Number(outTemp) > 0 && outRh !== ''

  // The last pair logged against THIS unit, so two dehus never get confused.
  const mine = readings
    .filter((r) => r.equipment_placement_id === equipment.id)
    .sort(
      (a, b) => new Date(b.taken_at).getTime() - new Date(a.taken_at).getTime(),
    )
  const lastOutlet = mine.find((r) => r.role === 'dehu_outlet')

  return (
    <Card className="bg-card w-full border-sky-400/60 p-2.5 shadow-lg dark:border-sky-500/50">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="min-w-0 text-sm font-medium">{label}</span>
        <button
          type="button"
          aria-label="Close"
          className="-m-2 p-2"
          onClick={onClose}
        >
          <X className="text-muted-foreground h-4 w-4" />
        </button>
      </div>

      {confirmPull && onPull ? (
        <div className="space-y-2">
          <p className="text-sm">
            Pull this unit on {visitLabel} and stop billing?
          </p>
          <p className="text-muted-foreground text-xs">
            The days it ran stay on the invoice. To move it to the tray, cancel
            and use Unassign.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              className="h-10"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setConfirmPull(false)
                setError('')
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="h-10"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (await onPull()) onClose()
                else setError('Could not pull equipment. Try again.')
              }}
            >
              Confirm pull
            </Button>
          </div>
        </div>
      ) : dehu ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground w-12 text-xs">Out</span>
            <Input
              className="h-9 flex-1 text-right"
              type="number"
              inputMode="decimal"
              placeholder="°F"
              aria-label="Outlet temperature"
              value={outTemp}
              onChange={(e) => setOutTemp(e.target.value)}
            />
            <Input
              className="h-9 flex-1 text-right"
              type="number"
              inputMode="decimal"
              placeholder="RH %"
              aria-label="Outlet relative humidity"
              value={outRh}
              onChange={(e) => setOutRh(e.target.value)}
            />
          </div>

          {outletGpp != null ? (
            <p className="text-muted-foreground text-xs tabular-nums">
              {outletGpp} GPP out
              {depression != null
                ? ` · pulling ${depression} from ${roomAirGpp} in the room`
                : ' · log the affected area to see the depression'}
            </p>
          ) : null}

          <Button
            size="sm"
            className={ACTION_BUTTON}
            disabled={busy || !complete}
            onClick={async () => {
              await onLogOutlet({
                temp_f: Number(outTemp),
                rh_pct: Number(outRh),
              })
              setOutTemp('')
              setOutRh('')
              onClose()
            }}
          >
            Save reading
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          Running since {new Date(equipment.placed_at).toLocaleDateString()}.
        </p>
      )}

      {!confirmPull && onUnassign && onPull && (
        <div className="mt-2 grid gap-1.5">
          <Button
            type="button"
            aria-label="Unassign"
            aria-description="Returns to the tray. Billing continues."
            className={`${ACTION_BUTTON} h-12 flex-col gap-0 px-1`}
            disabled={busy}
            onClick={async () => {
              if (await onUnassign()) onClose()
              else setError('Could not unassign equipment. Try again.')
            }}
          >
            <span className="flex items-center gap-1.5">
              <Inbox /> Unassign
            </span>
            <span className="text-xs font-normal">
              Back to tray · Billing continues
            </span>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="text-destructive h-10"
            disabled={busy}
            onClick={() => {
              setError('')
              setConfirmPull(true)
            }}
          >
            <Power /> Pull equipment
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive mt-2 text-xs">
          {error}
        </p>
      )}
      {dehu && !confirmPull && lastOutlet && (
        <p className="text-muted-foreground mt-2 border-t pt-2 text-xs">
          Last out: {lastOutlet.temp_f}°F / {lastOutlet.rh_pct}%
        </p>
      )}
    </Card>
  )
}
