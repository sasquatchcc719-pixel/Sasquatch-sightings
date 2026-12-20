import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'

export const PROPERTY_INVERTER_STALE_MS = 60_000
export const propertyInverterPayloadSchema = z
  .object({
    stationId: z.literal('shed-inverter'),
    observedAt: z.string().datetime({ offset: true }),
    battery_voltage_v: z.number().finite().min(0).max(80),
    battery_power_w: z.number().finite().min(-20000).max(20000).optional(),
    inverter_soc_pct: z.number().finite().min(0).max(100),
    inverter_temperature_c: z.number().finite().min(-40).max(150),
    dc_dc_temperature_c: z.number().finite().min(-40).max(150),
  })
  .strict()

/** Inverter estimates are not independently verified battery BMS readings. */
export async function loadPropertyInverter(now = Date.now()) {
  try {
    const { data, error } = await createAdminClient()
      .from('property_inverter_latest')
      .select('station_id,observed_at,received_at,readings')
      .eq('station_id', 'shed-inverter')
      .abortSignal(AbortSignal.timeout(3500))
      .maybeSingle()
    if (error || !data || !data.readings || typeof data.readings !== 'object')
      return null
    const parsed = propertyInverterPayloadSchema.safeParse({
      ...data.readings,
      stationId: data.station_id,
      observedAt: data.observed_at,
    })
    if (
      !parsed.success ||
      typeof data.received_at !== 'string' ||
      !Number.isFinite(Date.parse(data.received_at))
    )
      return null
    const age = now - Date.parse(parsed.data.observedAt)
    return {
      ...parsed.data,
      receivedAt: data.received_at,
      fresh: age >= -60_000 && age <= PROPERTY_INVERTER_STALE_MS,
      soc_verified: false as const,
    }
  } catch {
    return null
  }
}
