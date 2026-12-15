import { z } from 'zod'

export const rescheduleOfferSchema = z
  .object({
    appointment_date: z.iso.date(),
    start_time: z.iso.time({ precision: -1 }),
    end_time: z.iso.time({ precision: -1 }),
    staff_user_id: z.uuid(),
    expires_at: z.iso.datetime({ offset: true }),
  })
  .strict()

export const pendingRescheduleSchema = z
  .object({
    version: z.uuid(),
    offer: rescheduleOfferSchema
      .extend({ status: z.enum(['offered', 'declined', 'expired']) })
      .nullable(),
  })
  .strict()

export type PendingReschedule = z.infer<typeof pendingRescheduleSchema>

export function describePendingReschedule(
  pending: PendingReschedule | null | undefined,
): PendingReschedule | null {
  if (!pending) return null
  const { version, offer } = pending
  return {
    version,
    offer:
      offer?.status === 'offered' && Date.parse(offer.expires_at) <= Date.now()
        ? { ...offer, status: 'expired' }
        : offer,
  }
}
