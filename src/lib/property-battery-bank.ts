import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'

export const PROPERTY_BATTERY_BANK_STALE_MS = 60_000
export const propertyBatteryBankPayloadSchema = z
  .object({
    stationId: z.literal('shed-battery-bank'),
    observedAt: z.string().datetime({ offset: true }),
    source_kind: z.literal('ess_host_bank_bms'),
    individual_packs: z.literal(false),
    unit: z.literal(1),
    map_id: z.literal(1),
    voltage_v: z.number().finite().min(35).max(65),
    soc_pct: z.number().finite().min(0).max(100),
    temperature_c: z.number().finite().min(-50).max(100),
    current_a: z.number().finite().min(-500).max(500),
    remaining_ah: z.number().finite().min(0).max(668.457),
    full_ah: z.number().finite().min(1).max(655.35),
    error_raw: z.number().int().min(0).max(65535),
    warning_raw: z.number().int().min(0).max(65535),
  })
  .strict()
  .refine((p) => p.remaining_ah <= p.full_ah * 1.02, {
    message: 'Remaining capacity exceeds full capacity',
  })

/** Direct ESS host/bank BMS summary; no individual-pack attribution. */
export async function loadPropertyBatteryBank(now = Date.now()) {
  try {
    const { data, error } = await createAdminClient()
      .from('property_battery_bank_latest')
      .select('station_id,observed_at,received_at,readings')
      .eq('station_id', 'shed-battery-bank')
      .abortSignal(AbortSignal.timeout(3500))
      .maybeSingle()
    if (error || !data || !data.readings || typeof data.readings !== 'object')
      return null
    const parsed = propertyBatteryBankPayloadSchema.safeParse({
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
      fresh: age >= -60_000 && age <= PROPERTY_BATTERY_BANK_STALE_MS,
      soc_verified: true as const,
    }
  } catch {
    return null
  }
}
