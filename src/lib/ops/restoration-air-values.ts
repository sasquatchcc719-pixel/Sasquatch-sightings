export type AirStatus = 'measured' | 'unavailable' | 'test'
export type AirValues = {
  reading_status: AirStatus
  temp_f: number | null
  rh_pct: number | null
}

function numeric(value: unknown) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim()) return Number(value)
  return NaN
}

// The map's outlet form and older clients send just the two measurements.
export function airValues(input: {
  reading_status?: unknown
  temp_f?: unknown
  rh_pct?: unknown
}): AirValues | null {
  const { reading_status = 'measured', temp_f, rh_pct } = input
  if (reading_status === 'unavailable') {
    return temp_f == null && rh_pct == null
      ? { reading_status, temp_f: null, rh_pct: null }
      : null
  }
  if (reading_status !== 'measured' && reading_status !== 'test') return null
  const temp = numeric(temp_f)
  const rh = numeric(rh_pct)
  if (!Number.isFinite(temp) || !Number.isFinite(rh) || rh < 0 || rh > 100)
    return null
  return { reading_status, temp_f: temp, rh_pct: rh }
}
