import {
  DEHU_MODELS,
  DEFAULT_DEHU_MODEL,
  ratedDepression,
  type DehuModel,
} from '@/lib/ops/restoration-dehu-specs'

export type AirRole =
  | 'affected'
  | 'unaffected'
  | 'outside'
  /** Kept so readings logged before the intake was dropped still resolve. */
  | 'dehu_intake'
  | 'dehu_outlet'

/**
 * What you can log.
 *
 * There is no dehumidifier intake here on purpose. The air going into a dehu IS
 * the room air — Charles: *"we don't need the intake, it's just gonna be
 * whatever the room is"* — and the trade computes grain depression exactly that
 * way, as affected-area GPP minus the air coming out. Asking for it twice was
 * asking for the same reading under two names, and it left the depression
 * uncomputable whenever only one of them got logged.
 */
export const AIR_ROLES: Array<{ value: AirRole; label: string; hint: string }> =
  [
    {
      value: 'affected',
      label: 'Affected area',
      hint: 'inside the drying chamber',
    },
    {
      value: 'unaffected',
      label: 'Unaffected area',
      hint: 'a dry room in the same building',
    },
    { value: 'outside', label: 'Outside', hint: 'ambient, outdoors' },
    {
      value: 'dehu_outlet',
      label: 'Dehu outlet',
      hint: 'air coming out of the unit',
    },
  ]

/**
 * Grains of water per pound of dry air.
 *
 * Magnus-Tetens saturation vapour pressure, then the humidity ratio, then
 * grains. Standard sea-level pressure is used deliberately: field
 * thermo-hygrometers compute GPP the same way, and a number here that disagreed
 * with the one on the meter in Charles's hand would be worse than useless, even
 * if it were more truthful about Monument's elevation.
 */
export function grainsPerPound(tempF: number, rhPct: number): number | null {
  if (!Number.isFinite(tempF) || !Number.isFinite(rhPct)) return null
  if (rhPct < 0 || rhPct > 100) return null

  const tempC = ((tempF - 32) * 5) / 9
  const saturationHpa = 6.112 * Math.exp((17.67 * tempC) / (tempC + 243.5))
  const vapourHpa = saturationHpa * (rhPct / 100)
  const pressureHpa = 1013.25
  if (vapourHpa >= pressureHpa) return null

  const humidityRatio = (0.62198 * vapourHpa) / (pressureHpa - vapourHpa)
  return Math.round(humidityRatio * 7000 * 10) / 10
}

/** Dew point in °F — below the surface temperature is where condensation starts. */
export function dewPointF(tempF: number, rhPct: number): number | null {
  if (
    !Number.isFinite(tempF) ||
    !Number.isFinite(rhPct) ||
    rhPct <= 0 ||
    rhPct > 100
  ) {
    return null
  }
  const tempC = ((tempF - 32) * 5) / 9
  const gamma = (17.67 * tempC) / (tempC + 243.5) + Math.log(rhPct / 100)
  const dewC = (243.5 * gamma) / (17.67 - gamma)
  return Math.round(((dewC * 9) / 5 + 32) * 10) / 10
}

export type Reading = {
  role: AirRole | null
  tempF: number | null
  rhPct: number | null
  takenAt: string
}

export type Verdict = {
  status: 'good' | 'neutral' | 'unknown'
  headline: string
  detail: string
}

function gpp(r: Reading) {
  return r.tempF != null && r.rhPct != null
    ? grainsPerPound(r.tempF, r.rhPct)
    : null
}

function difference(a: number, b: number) {
  return Math.round((a - b) * 10) / 10
}

function missing(detail: string): Verdict {
  return { status: 'unknown', headline: '—', detail }
}

export function dehumidifierVerdict(
  roomAir: Reading,
  outlet: Reading,
  model: DehuModel = DEHU_MODELS[DEFAULT_DEHU_MODEL],
): Verdict {
  const room = gpp(roomAir)
  const out = gpp(outlet)
  if (room == null || out == null) {
    return missing(
      'Uses affected air and dehu outlet readings from this visit.',
    )
  }
  const drop = difference(room, out)
  const context =
    drop > 0
      ? `For reference, ${model.name} is rated at about ${Math.round(ratedDepression(model))} GPP at 80°F and 60% RH. Actual values vary with room conditions.`
      : 'A defrost cycle can temporarily affect this comparison.'
  return {
    status: drop > 0 ? 'good' : 'neutral',
    headline: `${drop} GPP`,
    detail: `Affected air ${room} GPP minus outlet ${out} GPP. ${context}`,
  }
}

export function dryGoalVerdict(
  affected: Reading,
  unaffected: Reading,
): Verdict {
  const room = gpp(affected)
  const reference = gpp(unaffected)
  if (room == null || reference == null) {
    return missing('Compares affected and unaffected air in the same building.')
  }
  const delta = difference(room, reference)
  const stale = sameDay(affected.takenAt, unaffected.takenAt)
    ? ''
    : ' Unaffected reading is from a different day.'
  return {
    status: 'neutral',
    headline: `${delta > 0 ? '+' : ''}${delta} GPP`,
    detail: `Affected ${room} GPP minus unaffected ${reference} GPP. A positive value means the affected air holds more moisture.${stale}`,
  }
}

export function ventilationNote(affected: Reading, outside: Reading): Verdict {
  const room = gpp(affected)
  const out = gpp(outside)
  if (room == null || out == null) {
    return missing('Compares outdoor air with the affected area on this visit.')
  }
  const delta = difference(room, out)
  return {
    status: 'neutral',
    headline: !delta
      ? 'Same GPP'
      : `${Math.abs(delta)} GPP ${delta > 0 ? 'drier' : 'wetter'}`,
    detail: `Outside ${out} GPP compared with ${room} GPP inside. This shows the moisture difference only.`,
  }
}

// The caller selects one measured affected reading per visit in visit order.
export function trendVerdict(readings: Reading[]): Verdict {
  const series = readings
    .filter((r) => r.role === 'affected')
    .map(gpp)
    .filter((v) => v != null)
  if (series.length < 2) {
    return {
      ...missing(
        'Tracks affected air from the first measured visit to this one.',
      ),
      headline: series.length ? 'Awaiting next visit' : '—',
    }
  }
  const first = series[0]
  const last = series[series.length - 1]
  const change = difference(last, first)
  return {
    status: change < 0 ? 'good' : 'neutral',
    headline: change
      ? `${change < 0 ? '↓' : '↑'} ${Math.abs(change)} GPP`
      : 'No change',
    detail: `First measured visit ${first} GPP · This visit ${last} GPP. Each visit uses its latest affected reading.`,
  }
}

function sameDay(a: string, b: string): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString()
}
