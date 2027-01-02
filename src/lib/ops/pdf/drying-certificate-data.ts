import {
  dryStandardTolerance,
  type DryStandardSource,
} from '@/lib/ops/restoration-moisture'
import type { DryingReportData } from '@/lib/ops/pdf/drying-report'

/**
 * What the certificate page is allowed to say, derived from the drying log.
 *
 * Kept separate from the rendering so the one thing that matters — whether
 * every monitored point actually reached its goal — is a pure function that a
 * test can pin. A certificate that overstates is worse than no certificate.
 */

export type CertificatePoint = {
  label: string
  material: string | null
  dryStandard: number
  source?: DryStandardSource | null
  dryingGoal: number
  finalReading: number
  finalReadingAt: string
  met: boolean
}

export type DryingCertificate = {
  points: CertificatePoint[]
  /** Points with no dry standard recorded — excluded, but disclosed. */
  excludedPointCount: number
  metCount: number
  allMet: boolean
  firstVisitDate: string | null
  finalVisitDate: string | null
  /** True when the last visit was an actual `final` visit, not a monitor. */
  finalVisitIsFinal: boolean
  issuedOn: string | null
  category: number | null
}

/** New drywall targets are exact. Legacy and other material benchmarks retain their tolerance. */
export function dryingGoalFor(
  dryStandard: number,
  source?: DryStandardSource | null,
): number {
  return dryStandard + dryStandardTolerance(source)
}

export function buildDryingCertificate(
  data: DryingReportData,
): DryingCertificate | null {
  const points: CertificatePoint[] = []
  let excludedPointCount = 0

  for (const point of data.readingPoints) {
    const last = point.readings[point.readings.length - 1]
    // A point with no standard, or no reading, cannot be attested to either
    // way. It is excluded from the table and disclosed in the note — dropping
    // it silently would misrepresent the scope of what was measured.
    if (
      point.dryStandard == null ||
      !Number.isFinite(point.dryStandard) ||
      last == null ||
      !Number.isFinite(last.value)
    ) {
      excludedPointCount += 1
      continue
    }
    const dryingGoal = dryingGoalFor(point.dryStandard, point.dryStandardSource)
    points.push({
      label: point.label,
      material: point.material,
      dryStandard: point.dryStandard,
      source: point.dryStandardSource,
      dryingGoal,
      finalReading: last.value,
      finalReadingAt: last.takenAt,
      // Compared on the same rounded values the document prints, so a row can
      // never read "9.9 <= 9.9" and be scored as a miss on hidden decimals.
      met:
        dryStandardTolerance(point.dryStandardSource) === 0
          ? last.value <= dryingGoal
          : round1(last.value) <= round1(dryingGoal),
    })
  }

  // Nothing measurable was recorded, so there is nothing to put a name to.
  if (points.length === 0) return null

  const dated = [...data.visits]
    .filter((v) => v.date)
    .sort((a, b) => a.date.localeCompare(b.date))
  const lastVisit = dated[dated.length - 1] ?? null

  return {
    points,
    excludedPointCount,
    metCount: points.filter((p) => p.met).length,
    allMet: excludedPointCount === 0 && points.every((p) => p.met),
    firstVisitDate: dated[0]?.date ?? null,
    finalVisitDate: lastVisit?.date ?? null,
    finalVisitIsFinal: lastVisit?.type === 'final',
    issuedOn: data.closedAt ?? lastVisit?.date ?? null,
    category: data.loss.category,
  }
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10
}
