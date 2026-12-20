import { z } from 'zod'
import { createAdminClient } from '@/supabase/server'

export const propertyUvRangeSchema = z.enum(['week', 'month', 'year', 'all'])
export type PropertyUvRange = z.infer<typeof propertyUvRangeSchema>
const uvHistorySchema = z
  .object({
    range: propertyUvRangeSchema,
    sample_period: z.enum(['hour', 'day', 'month']),
    archive_started_at: z.string().datetime({ offset: true }).nullable(),
    points: z.array(
      z
        .object({
          observed_at: z.string().datetime({ offset: true }),
          uv_index: z.number().finite().min(0).max(30),
        })
        .strict(),
    ),
  })
  .strict()

export async function loadPropertyUvHistory(
  range: PropertyUvRange,
  now = Date.now(),
) {
  const { data, error } = await createAdminClient()
    .rpc('read_property_uv_history', {
      p_range: range,
      p_now: new Date(now).toISOString(),
    })
    .abortSignal(AbortSignal.timeout(3500))
  const parsed = uvHistorySchema.safeParse(data)
  if (error || !parsed.success || parsed.data.range !== range)
    throw new Error('UV history unavailable')
  return parsed.data
}
