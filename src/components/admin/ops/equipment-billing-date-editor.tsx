'use client'

import { useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

// Native date controls have an intrinsic width on iOS. Size both grids
// from the available space inside a batch, including in the visit editor.
export const equipmentDateGrid =
  'grid min-w-0 grid-cols-1 gap-2 @min-[360px]:grid-cols-2'
// Some WebKit date pickers display today's date even when the value is empty.
export function EquipmentDateField({
  label,
  code,
  value,
  defaultValue,
  onChange,
  ...props
}: {
  label: 'In' | 'Out'
  code: string
  value?: string
  defaultValue?: string
  disabled?: boolean
  onBlur?: React.FocusEventHandler<HTMLInputElement>
  onChange?: React.ChangeEventHandler<HTMLInputElement>
}) {
  const [draft, setDraft] = useState(defaultValue)
  const running = label === 'Out' && !(value ?? draft)
  return (
    <label className="grid min-w-0 grid-cols-1 gap-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="relative min-w-0">
        <Input
          {...props}
          type="date"
          aria-label={`${code} ${label.toLowerCase()} date`}
          value={value}
          defaultValue={defaultValue}
          className={`peer h-11 w-full max-w-full min-w-0 px-2 sm:h-9 ${running ? 'focus:text-foreground text-transparent' : ''}`}
          onChange={(event) => {
            if (value === undefined) setDraft(event.target.value)
            onChange?.(event)
          }}
        />
        {running && (
          <span
            aria-hidden="true"
            className="text-muted-foreground pointer-events-none absolute inset-y-0 left-2 flex items-center text-sm peer-focus:hidden"
          >
            Still running
          </span>
        )}
      </span>
    </label>
  )
}

export function EquipmentBillingDateEditor({
  id,
  code,
  units,
  placedOn,
  removedOn,
  disabled = false,
  onSave,
}: {
  id: string
  code: string
  units: number
  placedOn: string
  removedOn: string | null
  disabled?: boolean
  onSave: (placedOn: string, removedOn: string | null) => Promise<boolean>
}) {
  const [inDate, setInDate] = useState(placedOn)
  const [outDate, setOutDate] = useState(removedOn ?? '')
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  )

  const changed = inDate !== placedOn || outDate !== (removedOn ?? '')
  const valid = Boolean(inDate) && (!outDate || outDate >= inDate)

  return (
    <div id={id} className="@container min-w-0 border-t py-2">
      <p className="text-muted-foreground mb-2 text-xs">
        Dates apply to {units === 1 ? 'this unit' : `all ${units} units`}. Leave
        Out blank while running.
      </p>
      <div className={equipmentDateGrid}>
        <EquipmentDateField
          label="In"
          code={code}
          value={inDate}
          disabled={disabled || status === 'saving'}
          onChange={(event) => {
            setInDate(event.target.value)
            setStatus('idle')
          }}
        />
        <EquipmentDateField
          label="Out"
          code={code}
          value={outDate}
          disabled={disabled || status === 'saving'}
          onChange={(event) => {
            setOutDate(event.target.value)
            setStatus('idle')
          }}
        />
        <Button
          size="sm"
          className="col-span-full h-10 bg-sky-700 text-white hover:bg-sky-600 sm:h-9 sm:min-w-28 sm:justify-self-start"
          disabled={disabled || status === 'saving' || !changed || !valid}
          onClick={async () => {
            setStatus('saving')
            const saved = await onSave(inDate, outDate || null)
            setStatus(saved ? 'saved' : 'error')
          }}
        >
          {status === 'saving' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : status === 'saved' ? (
            <Check className="h-4 w-4" />
          ) : null}
          {status === 'saving'
            ? 'Saving…'
            : status === 'saved'
              ? 'Saved'
              : 'Save dates'}
        </Button>
      </div>
      <div aria-live="polite" className="mt-1 text-xs empty:hidden">
        {!valid ? (
          <span className="text-destructive">
            {!inDate
              ? 'Enter an in date.'
              : 'Out date cannot be before the in date.'}
          </span>
        ) : status === 'error' ? (
          <span className="text-destructive">Could not save these dates.</span>
        ) : status === 'saved' ? (
          <span className="text-emerald-600 dark:text-emerald-400">
            Dates saved. The running bill has been refreshed.
          </span>
        ) : null}
      </div>
    </div>
  )
}
