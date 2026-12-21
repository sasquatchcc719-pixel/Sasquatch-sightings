import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'

export const propertyBatteryHistoryHoursSchema = z.union([
  z.literal(24),
  z.literal(168),
  z.literal(720),
  z.literal(8760),
])
const historySchema = z
  .object({
    hours: propertyBatteryHistoryHoursSchema,
    sample_minutes: z.union([
      z.literal(1),
      z.literal(15),
      z.literal(60),
      z.literal(360),
    ]),
    archive_started_at: z.string().datetime({ offset: true }).nullable(),
    points: z
      .array(
        z
          .object({
            observed_at: z.string().datetime({ offset: true }),
            soc_pct: z.number().finite().min(0).max(100),
            current_a: z.number().finite().min(-500).max(500),
            voltage_v: z.number().finite().min(35).max(65),
            temperature_c: z.number().finite().min(-50).max(100),
          })
          .strict(),
      )
      .max(2000),
  })
  .strict()

export async function loadPropertyBatteryHistory(
  hours: z.infer<typeof propertyBatteryHistoryHoursSchema>,
  now = Date.now(),
) {
  const { data, error } = await createAdminClient()
    .rpc('read_property_battery_bank_history', {
      p_hours: hours,
      p_now: new Date(now).toISOString(),
    })
    .abortSignal(AbortSignal.timeout(3500))
  const parsed = historySchema.safeParse(data)
  if (error || !parsed.success || parsed.data.hours !== hours)
    throw new Error('Battery history unavailable')
  return parsed.data
}
