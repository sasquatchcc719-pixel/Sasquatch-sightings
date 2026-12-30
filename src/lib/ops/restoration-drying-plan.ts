/**
 * Planning estimates only. The volume allowance for air movers is an app
 * heuristic, not an S500 air-mover formula or a measured airflow rating.
 * Dehumidifiers use the IICRC Initial Dehumidification Recommendation
 * Factors and Formulas, Imperial, revision 3.1.22.
 * Only equipment placed on the job is billed.
 */

export type LossClass = 1 | 2 | 3 | 4
export type DehumidifierType = 'lgr' | 'conventional' | 'desiccant'

export type AirflowDensity = 'open' | 'normal' | 'dense'

/** IICRC Initial Dehumidification factor chart, Imperial rev 3.1.22. */
export const DEHU_FACTORS: Record<DehumidifierType, Record<LossClass, number | null>> = {
  conventional: { 1: 100, 2: 40, 3: 30, 4: null },
  lgr: { 1: 100, 2: 50, 3: 40, 4: 40 },
  // Desiccant is sized by air changes per hour, not pints.
  desiccant: { 1: 1, 2: 2, 3: 3, 4: 3 },
}

// Convert the original spacing presets to fixed volumes using an 8 ft
// reference ceiling. Actual ceiling height only enters the room volume.
const CUBIC_FT_PER_MOVER: Record<AirflowDensity, number> = {
  open: 70 * 8,
  normal: 60 * 8,
  dense: 50 * 8,
}

export type AreaInput = {
  name?: string
  /** Entire room inside the drying chamber. Affected SF remains a separate billing input. */
  floorSqft?: number | null
  affectedSqft?: number | null
  ceilingHeightFt: number | null
  /** Wet ceiling and wall above ~2 ft. */
  affectedWallCeilingSqft?: number | null
  /** Wall insets and offsets greater than 18 inches. */
  insetsOffsets?: number | null
}

export type AreaAirMovers = {
  name: string
  affectedSqft: number
  floorSqft: number
  ceilingHeightFt: number
  cubicFt: number
  missingFloor: boolean
  assumedHeight: boolean
  total: number
}

export type DryingSuggestion = {
  totalFloorSqft: number
  totalAffectedSqft: number
  totalCubicFt: number
  cubicFtPerMover: number
  airMovers: number
  perArea: AreaAirMovers[]
  /** Null for Class 4 on a conventional unit, which the chart marks N/A. */
  dehumidifierPintsPerDay: number | null
  dehuFactor: number | null
  suggestedDehu: 'DHM>' | 'DHM>>' | null
  dehuCount: number
  /** Desiccant sizing is CFM, not pints. */
  desiccantCfm: number | null
}

/**
 * AHAM ratings for the two dehumidifiers Charles runs, taken as the LOW end of
 * each Xactimate band. Erring low means the plan never under-sizes.
 *
 * Air movers are `DRY` — "Air mover (per 24 hour period)" at $24.50/day, which
 * is what Charles runs and bills. `DRY+` and `DRY++` are axial-fan codes and are
 * not used, though they remain in the catalog.
 */
const SMALL_DEHU_AHAM = 70 // DHM>  (70-109 ppd band)
const LARGE_DEHU_AHAM = 110 // DHM>> (110-159 ppd band)

// Only the room footprint and ceiling determine air volume. Never infer
// a missing footprint from the quantity entered for affected surfaces.
export function roomAirVolume(
  floorArea: number | null | undefined,
  ceilingHeight: number | null,
) {
  const floor = Number(floorArea)
  const ceiling = Number(ceilingHeight)
  const missingFloor = !Number.isFinite(floor) || floor <= 0
  const assumedHeight = !Number.isFinite(ceiling) || ceiling <= 0
  const floorSqft = missingFloor ? 0 : floor
  const ceilingHeightFt = assumedHeight ? 8 : ceiling
  return {
    floorSqft,
    ceilingHeightFt,
    cubicFt: floorSqft * ceilingHeightFt,
    missingFloor,
    assumedHeight,
  }
}

export function buildDryingPlan(
  areas: AreaInput[],
  options: {
    lossClass?: LossClass | null
    dehuType?: DehumidifierType
    density?: AirflowDensity
  } = {},
): DryingSuggestion {
  const lossClass = (options.lossClass ?? 2) as LossClass
  const dehuType = options.dehuType ?? 'lgr'
  const density = options.density ?? 'normal'

  const cubicFtPerMover = CUBIC_FT_PER_MOVER[density]

  let totalFloorSqft = 0
  let totalAffectedSqft = 0
  let totalCubicFt = 0
  const perArea: AreaAirMovers[] = []

  for (const area of areas) {
    const wet = Number(area.affectedSqft)
    const sqft = Number.isFinite(wet) && wet > 0 ? wet : 0
    const volume = roomAirVolume(area.floorSqft, area.ceilingHeightFt)

    totalFloorSqft += volume.floorSqft
    totalAffectedSqft += sqft
    totalCubicFt += volume.cubicFt

    // Round per room so separate small rooms each get a mover.
    const cubicFt = Math.round(volume.cubicFt * 100) / 100
    perArea.push({
      name: area.name ?? 'Area',
      affectedSqft: sqft,
      ...volume,
      cubicFt,
      total: Math.ceil(cubicFt / cubicFtPerMover),
    })
  }

  totalFloorSqft = Math.round(totalFloorSqft * 100) / 100
  totalAffectedSqft = Math.round(totalAffectedSqft * 100) / 100
  totalCubicFt = Math.round(totalCubicFt * 100) / 100
  const airMovers = perArea.reduce((sum, a) => sum + a.total, 0)

  const factor = DEHU_FACTORS[dehuType][lossClass]

  if (dehuType === 'desiccant') {
    // Cubic Footage x ACH / 60 = Total CFM
    const cfm = factor ? Math.ceil((totalCubicFt * factor) / 60) : null
    return {
      totalFloorSqft,
      totalAffectedSqft,
      totalCubicFt,
      cubicFtPerMover,
      airMovers,
      perArea,
      dehumidifierPintsPerDay: null,
      dehuFactor: factor,
      suggestedDehu: null,
      dehuCount: 0,
      desiccantCfm: cfm,
    }
  }

  // Cubic Footage / Chart Factor = Total PPD / AHAM rating = number of units
  const ppd = factor && totalCubicFt > 0 ? Math.ceil(totalCubicFt / factor) : null

  let suggestedDehu: DryingSuggestion['suggestedDehu'] = null
  let dehuCount = 0
  if (ppd && ppd > 0) {
    if (ppd <= SMALL_DEHU_AHAM) {
      suggestedDehu = 'DHM>'
      dehuCount = 1
    } else {
      suggestedDehu = 'DHM>>'
      dehuCount = Math.ceil(ppd / LARGE_DEHU_AHAM)
    }
  }

  return {
    totalFloorSqft,
    totalAffectedSqft,
    totalCubicFt,
    cubicFtPerMover,
    airMovers,
    perArea,
    dehumidifierPintsPerDay: ppd,
    dehuFactor: factor,
    suggestedDehu,
    dehuCount,
    desiccantCfm: null,
  }
}

/**
 * The alternative in S500 §12.5.3 for losses that mainly wet the lower wall with
 * little floor migration: one air mover per 14 affected linear feet of wall.
 * Explicitly NOT to be combined with the square-foot calculation.
 */
export function airMoversByWallLength(affectedWallLinearFt: number): number {
  const feet = Number(affectedWallLinearFt)
  if (!Number.isFinite(feet) || feet <= 0) return 0
  return Math.ceil(feet / 14)
}
