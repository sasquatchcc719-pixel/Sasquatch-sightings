'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  centeredOpening,
  closetWalls,
  exposedClosetRuns,
  openingRun,
  roundFeet,
  type MappedCloset,
} from '@/lib/ops/restoration-plan-geometry'
import { type ResolvedWall } from '@/lib/ops/restoration-walls'

type Props = {
  draft: MappedCloset
  boundary: ResolvedWall[]
  adjusting: boolean
  busy: boolean
  onAdjust: (value: boolean) => void
  onChange: (next: MappedCloset) => void
  onCancel: () => void
  onSave: () => void
  onRemove: () => void
}

export function ClosetEditor({
  draft,
  boundary,
  adjusting,
  busy,
  onAdjust,
  onChange,
  onCancel,
  onSave,
  onRemove,
}: Props) {
  const panel = useRef<HTMLFieldSetElement>(null)
  useEffect(() => {
    // Inserting controls above the drawing can push a small phone's map offscreen.
    const editor = panel.current
    const canvas = editor?.nextElementSibling
    if (editor && canvas && canvas.getBoundingClientRect().bottom > window.innerHeight - 80) {
      editor.scrollIntoView?.({ block: 'start' })
    }
  }, [])
  const door = draft.opening
  const run = openingRun(exposedClosetRuns(draft, boundary), door)
  const { lengthFt } = closetWalls(draft, boundary)
  return (
    <fieldset
      ref={panel}
      disabled={busy}
      aria-label="Closet draft"
      className="mb-2 scroll-mt-20 space-y-2 rounded-lg border border-teal-600/60 bg-teal-500/5 p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          Closet · {draft.width}′ × {draft.depth}′
        </strong>
        <span className="text-muted-foreground text-xs">
          {lengthFt} LF of new wall
        </span>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          type="button"
          variant={adjusting ? 'default' : 'outline'}
          aria-pressed={adjusting}
          onClick={() => onAdjust(true)}
        >
          Adjust walls
        </Button>
        <Button
          size="sm"
          type="button"
          variant={adjusting ? 'outline' : 'default'}
          aria-pressed={!adjusting}
          onClick={() => onAdjust(false)}
        >
          Door opening
        </Button>
      </div>
      {adjusting ? (
        <p>Drag a wall to slide just that side. Drag a corner to resize or the center to move the closet.</p>
      ) : door && run ? (
        <>
          <p>
            Drag the gold ends to resize the opening. Slide the middle to move
            it or tap another exposed side.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs">
              Opening width (ft)
              <Input
                key={door.widthFt}
                type="number"
                inputMode="decimal"
                className="mt-1 w-28"
                min={0.1}
                step="any"
                max={roundFeet(run.to - run.from)}
                defaultValue={door.widthFt}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                onBlur={(event) => {
                  const width = Number(event.currentTarget.value)
                  const opening = centeredOpening(
                    run,
                    width >= 0.1 ? width : door.widthFt,
                    door.offsetFt + door.widthFt / 2,
                  )
                  event.currentTarget.value = String(opening.widthFt)
                  if (opening.widthFt !== door.widthFt)
                    onChange({ ...draft, opening })
                }}
              />
            </label>
            <label className="min-w-28 flex-1 text-xs">
              Position
              <input
                type="range"
                className="mt-1 block h-9 w-full accent-teal-600"
                min={run.from}
                max={roundFeet(run.to - door.widthFt)}
                step={0.01}
                value={door.offsetFt}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    opening: {
                      ...door,
                      offsetFt: Number(event.currentTarget.value),
                    },
                  })
                }
              />
            </label>
          </div>
        </>
      ) : (
        <p role="alert">
          Move or resize the closet to leave an exposed side for the door.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="button"
          disabled={!run || busy}
          onClick={onSave}
        >
          Save closet
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {draft.id ? (
          <Button
            size="sm"
            type="button"
            variant="ghost"
            className="text-destructive ml-auto"
            onClick={onRemove}
          >
            Remove closet
          </Button>
        ) : null}
      </div>
    </fieldset>
  )
}
