'use client'

import { useState } from 'react'
import { ChevronDown, Plus, Wind, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  airValues,
  type AirStatus,
  type AirValues,
} from '@/lib/ops/restoration-air-values'
import {
  AIR_ROLES,
  grainsPerPound,
  dewPointF,
  dehumidifierVerdict,
  dryGoalVerdict,
  ventilationNote,
  trendVerdict,
  type AirRole,
  type Verdict,
} from '@/lib/ops/restoration-psychrometry'

export type AirReading = AirValues & {
  id: string
  appointment_id: string | null
  role: AirRole | null
  location: string
  equipment_placement_id: string | null
  taken_at: string
}

type Props = {
  readings: AirReading[]
  activeVisitId: string | null
  visitIds: string[]
  visitLabel: string
  busy: boolean
  onLog: (
    reading: AirValues & { role: AirRole; location: string },
  ) => Promise<boolean>
  onEdit: (readingId: string, patch: AirValues) => Promise<unknown>
  onRemove: (readingId: string) => Promise<unknown>
}

const selectClass =
  'border-input bg-background h-10 w-full min-w-0 rounded-md border px-1.5 text-sm'
const chevron = (
  <ChevronDown
    aria-hidden
    className="text-muted-foreground size-4 shrink-0 group-open:rotate-180"
  />
)
const rowClass =
  'flex min-h-11 cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 hover:bg-muted/40 [&::-webkit-details-marker]:hidden'

function Condition({ label, value }: { label: string; value: Verdict }) {
  const color =
    value.status === 'good'
      ? 'text-emerald-700 dark:text-emerald-300'
      : value.status === 'neutral'
        ? 'text-sky-700 dark:text-sky-300'
        : 'text-muted-foreground'
  return (
    <details className="group">
      <summary className={rowClass}>
        <span className="flex-1">{label}</span>
        <span className={`text-right font-medium tabular-nums ${color}`}>
          {value.headline}
        </span>
        {chevron}
      </summary>
      <p className="text-muted-foreground px-2.5 pb-3 leading-relaxed">
        {value.detail}
      </p>
    </details>
  )
}

function toReading(row?: AirReading) {
  return {
    role: row?.role ?? null,
    tempF: row?.temp_f ?? null,
    rhPct: row?.rh_pct ?? null,
    takenAt: row?.taken_at ?? '',
  }
}

function Conditions({
  readings,
  activeVisitId,
  visitIds,
}: Pick<Props, 'readings' | 'activeVisitId' | 'visitIds'>) {
  // The detail API orders by taken_at, then created_at for same-visit entries.
  const current = new Map<string, AirReading>()
  const history = new Map<string, AirReading>()
  for (const row of readings) {
    if (row.reading_status !== 'measured' || !row.appointment_id || !row.role)
      continue
    if (row.appointment_id === activeVisitId) current.set(row.role, row)
    if (row.role === 'affected') history.set(row.appointment_id, row)
  }
  if (!activeVisitId || !current.size) return null
  const affected = toReading(current.get('affected'))
  const series = visitIds
    .slice(0, visitIds.indexOf(activeVisitId) + 1)
    .flatMap((id) => (history.has(id) ? [toReading(history.get(id))] : []))
  const trend =
    current.has('affected') && series.length > 1 ? trendVerdict(series) : null
  return (
    <section aria-label="Drying conditions">
      <h3 className="mb-1.5 text-sm font-medium">Drying conditions</h3>
      <div className="divide-border/60 divide-y rounded-lg border text-xs">
        {trend && trend.status !== 'unknown' && (
          <Condition label="Drying trend" value={trend} />
        )}
        <Condition
          label="Grain depression"
          value={dehumidifierVerdict(
            affected,
            toReading(current.get('dehu_outlet')),
          )}
        />
        <Condition
          label="Vs. unaffected"
          value={dryGoalVerdict(affected, toReading(current.get('unaffected')))}
        />
        <Condition
          label="Outdoor air"
          value={ventilationNote(affected, toReading(current.get('outside')))}
        />
      </div>
    </section>
  )
}

function ReadingForm({
  reading,
  busy,
  onLog,
  onEdit,
  onRemove,
  fixedRole,
  onSaved,
}: Pick<Props, 'busy' | 'onLog' | 'onEdit'> & {
  reading?: AirReading
  onRemove?: Props['onRemove']
  fixedRole?: AirRole
  onSaved?: () => void
}) {
  const [role, setRole] = useState<AirRole>('affected')
  const [location, setLocation] = useState('')
  const [status, setStatus] = useState<AirStatus>(
    reading?.reading_status ?? 'measured',
  )
  const [temp, setTemp] = useState(String(reading?.temp_f ?? ''))
  const [rh, setRh] = useState(String(reading?.rh_pct ?? ''))
  const [failed, setFailed] = useState(false)
  const gap = status === 'unavailable'
  const values = airValues({
    reading_status: status,
    temp_f: gap ? null : temp,
    rh_pct: gap ? null : rh,
  })
  const gpp = values && !gap ? grainsPerPound(Number(temp), Number(rh)) : null
  const dew = values && !gap ? dewPointF(Number(temp), Number(rh)) : null

  async function save() {
    if (!values || busy) return
    setFailed(false)
    const ok = reading
      ? await onEdit(reading.id, values)
      : await onLog({ ...values, role: fixedRole ?? role, location: location.trim() })
    if (!ok) return setFailed(true)
    onSaved?.()
    if (!reading) {
      setTemp('')
      setRh('')
      setLocation('')
      if (gap) setStatus('measured')
    }
  }

  return (
    <fieldset
      disabled={busy}
      className="grid min-w-0 grid-cols-2 items-end gap-2 text-xs @min-[480px]:grid-cols-4"
    >
      {!reading && !fixedRole && (
        <label className="grid min-w-0 gap-1">
          Where
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as AirRole)}
            className={selectClass}
          >
            {AIR_ROLES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label
        className={
          reading || fixedRole ? 'col-span-2 grid min-w-0 gap-1' : 'grid min-w-0 gap-1'
        }
      >
        Status
        <select
          aria-label={reading ? 'Edit status' : 'Status'}
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as AirStatus)}
        >
          <option value="measured">Measured</option>
          <option value="unavailable">Unavailable</option>
          <option value="test">Test</option>
        </select>
      </label>
      {!reading && !fixedRole && (
        <label className="col-span-2 grid min-w-0 gap-1 @min-[480px]:row-start-2">
          Label
          <Input
            className="h-10"
            placeholder="Optional location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </label>
      )}
      {!gap && (
        <>
          <label className="grid min-w-0 gap-1">
            Temp °F
            <Input
              aria-label={reading ? 'Edit temperature' : 'Temperature'}
              className="h-10"
              type="number"
              step="any"
              inputMode="decimal"
              value={temp}
              onChange={(e) => setTemp(e.target.value)}
            />
          </label>
          <label className="grid min-w-0 gap-1">
            RH %
            <Input
              aria-label={reading ? 'Edit humidity' : 'Relative humidity'}
              className="h-10"
              type="number"
              min={0}
              max={100}
              step="any"
              inputMode="decimal"
              value={rh}
              onChange={(e) => setRh(e.target.value)}
            />
          </label>
        </>
      )}
      {status !== 'measured' && (
        <p className="text-muted-foreground col-span-2">
          {gap
            ? reading?.temp_f != null
              ? 'Saving clears both numbers for this entry.'
              : 'Records a gap for this visit.'
            : 'Test only. Excluded from comparisons, reports and generated notes.'}
        </p>
      )}
      <div className="col-span-2 flex flex-wrap items-center gap-2">
        {gpp != null && (
          <span className="text-muted-foreground tabular-nums">
            {gpp} GPP{dew != null && ` · Dew point ${dew}°F`}
          </span>
        )}
        {reading && onRemove && (
          <Button
            type="button"
            className="text-destructive h-10"
            variant="ghost"
            size="sm"
            onClick={() => void onRemove(reading.id)}
          >
            Remove
          </Button>
        )}
        <Button
          type="button"
          disabled={!values}
          onClick={() => void save()}
          className="ml-auto h-10 bg-sky-600 text-white hover:bg-sky-500"
        >
          {reading ? 'Save' : 'Log'}
        </Button>
      </div>
      {failed && (
        <p className="text-destructive col-span-2" role="alert">
          Couldn’t save. Your entry is still here.
        </p>
      )}
    </fieldset>
  )
}

const mapAirRoles = [
  { value: 'affected', label: 'Affected' },
  { value: 'unaffected', label: 'Unaffected' },
  { value: 'outside', label: 'Outside' },
] as const

const mapAirSummaryRoles = [
  ...mapAirRoles,
  { value: 'dehu_outlet', label: 'Dehu outlet' },
] as const

export function MapAirReadings({
  readings,
  activeVisitId,
  busy,
  onLog,
  onEdit,
}: Pick<Props, 'readings' | 'activeVisitId' | 'busy' | 'onLog' | 'onEdit'>) {
  const [panel, setPanel] = useState<'closed' | 'summary' | 'edit'>('closed')
  const [role, setRole] = useState<AirRole>('affected')
  const existing = readings.findLast(reading =>
    reading.appointment_id === activeVisitId && reading.role === role &&
    !reading.equipment_placement_id,
  )
  const label = mapAirRoles.find(item => item.value === role)?.label

  if (panel !== 'edit') {
    const rows = mapAirSummaryRoles.flatMap(item => {
      const readingsAtLocation = activeVisitId ? readings.filter(reading =>
        reading.appointment_id === activeVisitId && reading.role === item.value &&
        (item.value === 'dehu_outlet' || !reading.equipment_placement_id),
      ) : []
      const latest = readingsAtLocation.findLast(reading => reading.reading_status !== 'test')
        ?? readingsAtLocation.at(-1)
      return latest ? [{ ...item, latest }] : []
    })

    if (panel === 'closed') {
      return (
        <Button type="button" size="sm" variant="outline"
          className="bg-background/95 h-8 gap-1 px-1.5 text-[11px] shadow-md"
          aria-expanded={false} disabled={busy} onClick={() => setPanel(rows.length ? 'summary' : 'edit')}>
          <Wind className="size-3.5" aria-hidden="true" /> Air readings
        </Button>
      )
    }

    return (
      <div className="bg-background/95 border-border/70 max-w-full overflow-hidden rounded-lg border shadow-md">
        <table aria-label="Logged air readings for this visit" className="text-xs leading-4 tabular-nums">
          <thead className="bg-muted/35 text-muted-foreground">
            <tr>
              <th scope="col" className="text-foreground text-left">
                <Button type="button" size="sm" variant="ghost" className="gap-1 px-1.5"
                  aria-label="Air readings" aria-expanded={true} onClick={() => setPanel('closed')}>
                  Air <ChevronDown className="text-muted-foreground size-3.5 rotate-180" aria-hidden="true" />
                </Button>
              </th>
              <th scope="col" className="px-1 text-right font-medium">°F</th>
              <th scope="col" className="px-1 text-right font-medium">RH</th>
              <th scope="col" className="pr-1.5 pl-1 text-right font-medium">GPP</th>
            </tr>
          </thead>
          <tbody className="divide-border/50 border-border/70 divide-y border-t">
            {rows.map(({ value, label, latest }) => {
              const { temp_f: temp, rh_pct: rh, reading_status: status } = latest
              const measured = status === 'measured' && temp != null && rh != null
              return (
                <tr key={value}>
                  <th scope="row" className="py-0.5 pr-1 pl-1.5 text-left font-medium">{label}</th>
                  {measured ? (
                    <>
                      <td className="text-foreground/85 px-1 text-right">{temp}</td>
                      <td className="text-foreground/85 px-1 text-right">{rh}%</td>
                      <td className="text-foreground/85 pr-1.5 pl-1 text-right">{grainsPerPound(temp, rh) ?? '—'}</td>
                    </>
                  ) : (
                    <td colSpan={3} className="text-muted-foreground pr-1.5 text-right">
                      {status === 'unavailable' ? 'Unavailable' : status === 'test' ? 'Test only' : 'Incomplete'}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        <Button type="button" size="sm" variant="ghost"
          className="border-border/70 w-full rounded-none border-t"
          disabled={busy} onClick={() => setPanel('edit')}>
          Log or edit
        </Button>
      </div>
    )
  }

  return (
    <section aria-label="Map air readings"
      className="bg-card border-border/60 w-64 max-w-full rounded-lg border p-2 shadow-lg">
      <div className="flex items-center justify-between gap-1">
        <h3 className="text-sm font-semibold">Air readings</h3>
        <button type="button" className="grid size-8 place-items-center rounded-md hover:bg-muted"
          aria-label="Close air readings" disabled={busy} onClick={() => setPanel('closed')}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div role="group" aria-label="Where you took the air reading" className="mb-2 grid grid-cols-3 gap-1">
        {mapAirRoles.map(item => (
          <button key={item.value} type="button" aria-pressed={role === item.value}
            disabled={busy} onClick={() => setRole(item.value)}
            className="min-h-9 min-w-0 rounded-md border px-1 text-xs aria-pressed:border-sky-600 aria-pressed:bg-sky-600 aria-pressed:text-white">
            {item.label}
          </button>
        ))}
      </div>
      {existing?.location && existing.location !== role && existing.location !== label && (
        <p className="text-muted-foreground mb-1 text-xs">{existing.location}</p>
      )}
      <ReadingForm key={[role, existing?.id, existing?.temp_f, existing?.rh_pct, existing?.reading_status].join('/')}
        fixedRole={role} reading={existing} busy={busy} onLog={onLog} onEdit={onEdit}
        onSaved={() => setPanel('closed')} />
    </section>
  )
}

function LogForm(props: Props & { empty: boolean }) {
  const [expanded, setExpanded] = useState(props.empty)
  const open = props.empty || expanded
  return (
    <>
      <div className="flex items-center justify-between gap-1">
        <p className="text-muted-foreground text-xs">{props.visitLabel}</p>
        {!props.empty && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1 px-2 text-xs"
            aria-expanded={open}
            onClick={() => setExpanded(!open)}
          >
            {open ? (
              'Hide form'
            ) : (
              <>
                <Plus className="size-3.5" /> Add reading
              </>
            )}
          </Button>
        )}
      </div>
      <div hidden={!open}>
        <ReadingForm {...props} />
      </div>
    </>
  )
}

export function AirReadingsCard(props: Props) {
  const { readings, activeVisitId } = props
  if (!activeVisitId)
    return (
      <p className="text-muted-foreground text-sm">
        Select a visit to log air readings.
      </p>
    )
  const mine = readings
    .filter((r) => r.appointment_id === activeVisitId)
    .reverse()
  return (
    <div key={activeVisitId} className="@container flex min-w-0 flex-col gap-2">
      <LogForm {...props} empty={!mine.length} />
      <Conditions {...props} />
      {mine.length > 0 ? (
        <div className="divide-border/60 divide-y rounded-lg border text-xs">
          {mine.map((r) => {
            const label =
              AIR_ROLES.find((option) => option.value === r.role)?.label ??
              (r.role === 'dehu_intake' ? 'Dehu intake' : r.location)
            const place =
              r.location && r.location !== r.role && r.location !== label
                ? r.location
                : ''
            const gpp =
              r.temp_f != null && r.rh_pct != null
                ? grainsPerPound(r.temp_f, r.rh_pct)
                : null
            return (
              <details
                className="group"
                key={[r.id, r.reading_status, r.temp_f, r.rh_pct].join('/')}
              >
                <summary className={rowClass}>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="font-medium">{label}</span>
                    {place && (
                      <span className="text-muted-foreground"> · {place}</span>
                    )}
                    {r.reading_status !== 'unavailable' && (
                      <span className="text-muted-foreground block tabular-nums">
                        {r.temp_f}°F · {r.rh_pct}% RH
                      </span>
                    )}
                  </span>
                  {r.reading_status === 'test' && (
                    <span className="text-amber-700 dark:text-amber-300">
                      Test
                    </span>
                  )}
                  <span className="tabular-nums">
                    {r.reading_status === 'unavailable'
                      ? 'Unavailable'
                      : gpp != null
                        ? `${gpp} GPP`
                        : '—'}
                  </span>
                  {chevron}
                </summary>
                <div className="bg-muted/20 px-2.5 py-3">
                  <ReadingForm reading={r} {...props} />
                </div>
              </details>
            )
          })}
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          No readings for this visit.
        </p>
      )}
    </div>
  )
}
