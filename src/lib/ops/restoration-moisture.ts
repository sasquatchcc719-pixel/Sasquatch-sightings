/**
 * How wet is wet, per material.
 *
 * The colour on a reading pin has to mean something, and the honest way to do
 * that is the way the S500 does it: judge a reading against the DRY STANDARD for
 * that material — what unaffected material of the same kind reads in the same
 * building — not against an absolute number. A 15% reading is fine on framing
 * that reads 14% upstairs and alarming on drywall that reads 8%.
 *
 * The bands come from Charles's own practice, given for wood framing:
 *
 *   > "the baseline was 10% which I think is pretty common. Once we get it down
 *   > to 10% it would be in the green but anything even close to it so maybe
 *   > anything below like 12 or something would be green, and then something
 *   > between 12 and I don't know 25 would be yellow, and then above 25 red."
 *
 * Expressed as offsets from the standard that is dry ≤ +2, drying ≤ +15, wet
 * beyond — which reproduces his numbers exactly for a standard of 10 and
 * generalises to a material whose standard is not 10.
 *
 * Reference for the defaults below: normal drywall reads roughly 5–12% with 17%+
 * counted as elevated, and 2x framing normally sits around 10–15%; the S500 puts
 * softwood framing near 9.2% WME at 70°F/50% RH and defines an acceptable dry
 * standard relative to unaffected material rather than absolutely.
 */

export const DEFAULT_DRYWALL_TARGET = 10

export type DryStandardSource = 'drywall_default' | 'drywall_measured' | 'field_measurement'

export function dryStandardTolerance(source?: DryStandardSource | null): number {
  return source === 'drywall_default' || source === 'drywall_measured' ? 0 : DRY_WITHIN
}

export function dryStandardLabel(source?: DryStandardSource | null): string {
  if (source === 'drywall_default') return 'Default drywall target'
  if (source === 'field_measurement' || source === 'drywall_measured') return 'Measured benchmark'
  return 'Recorded benchmark'
}

export type MoistureBand = 'dry' | 'drying' | 'wet' | 'unknown'

/** Offsets from the dry standard, in the meter's own units. */
export const DRY_WITHIN = 2
export const DRYING_WITHIN = 15

/** Standards stored when a point is created. Keep display-only references
 * separate so they are never reported as measured values. */
export const DEFAULT_DRY_STANDARD: Record<string, number> = {
  Framing: 10,
  Subfloor: 10,
  Hardwood: 10,
  Trim: 10,
  Cabinet: 10,
}

export function defaultDryStandard(material: string | null | undefined): number | null {
  if (!material) return null
  return DEFAULT_DRY_STANDARD[material] ?? null
}

/** The team's starting reference for drywall is 10 on the meter scale.
 * A point's own standard always wins, including zero. */
export function displayDryStandard(point: {
  material: string | null
  dry_standard: number | null
}): number | null {
  return point.dry_standard ?? (point.material === 'Drywall' ? DEFAULT_DRYWALL_TARGET : defaultDryStandard(point.material))
}

/**
 * Where a reading sits against its dry standard.
 *
 * Returns 'unknown' rather than guessing when there is no standard or no
 * reading — a grey pin says "nobody has told me what dry is here", which is
 * true and useful. A green one would be a lie.
 */
export function moistureBand(
  value: number | null | undefined,
  dryStandard: number | null | undefined,
  source?: DryStandardSource | null,
): MoistureBand {
  if (value == null || !Number.isFinite(Number(value))) return 'unknown'
  if (dryStandard == null || !Number.isFinite(Number(dryStandard))) return 'unknown'
  const over = Number(value) - Number(dryStandard)
  if (over <= dryStandardTolerance(source)) return 'dry'
  if (over <= DRYING_WITHIN) return 'drying'
  return 'wet'
}

export function moistureBandForPoint(
  value: number | null | undefined,
  point: {
    material: string | null
    dry_standard: number | null
    dry_standard_source?: DryStandardSource | null
  },
): MoistureBand {
  if (point.material === 'Drywall' && point.dry_standard === null &&
      point.dry_standard_source !== 'drywall_default') return 'unknown'
  return moistureBand(value, displayDryStandard(point), point.dry_standard_source)
}

export function revisedDryStandard(
  entered: string,
  current: number | null,
  source?: DryStandardSource | null,
): string | undefined {
  const value = entered.trim()
  if (source === 'drywall_default') return value || undefined
  return value === String(current ?? '') ? undefined : value
}

/** Pin colours. Amber rather than yellow so white text on it stays readable. */
export const BAND_PIN_CLASS: Record<MoistureBand, string> = {
  dry: 'bg-emerald-600',
  drying: 'bg-amber-500',
  wet: 'bg-red-600',
  unknown: 'bg-slate-500',
}

export const BAND_LABEL: Record<MoistureBand, string> = {
  dry: 'at dry standard',
  drying: 'still drying',
  wet: 'wet',
  unknown: 'no dry standard set',
}
