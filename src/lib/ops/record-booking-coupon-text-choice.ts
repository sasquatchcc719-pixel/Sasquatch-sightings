import type { createAdminClient } from '@/supabase/server'
import {
  couponTextDisclosure,
  couponTextQuestion,
  couponTextYes,
  type BookingCouponTextChoice,
} from './booking-coupon-texts'
import { normalizeFillPhone } from './tomorrow-fill-rules'

const bookingDecline = 'booking_coupon_texts_declined'

export async function recordBookingCouponTextChoice(
  db: ReturnType<typeof createAdminClient>,
  customerId: string,
  phone: string,
  choice: BookingCouponTextChoice,
  channel: 'website' | 'phone',
) {
  const normalizedPhone = normalizeFillPhone(phone)
  if (!normalizedPhone) return

  const now = new Date().toISOString()
  const phoneRequest = choice === 'yes' && channel === 'phone'
  const values = {
    phone_normalized: normalizedPhone,
    updated_at: now,
    ...(phoneRequest
      ? { status: 'unknown', source: 'phone_booking_requested' }
      : choice === 'yes'
        ? {
            status: 'opted_in',
            source: 'website_booking',
            disclosure: [
              couponTextQuestion,
              couponTextYes,
              couponTextDisclosure,
            ].join(' '),
            consented_at: now,
            opted_out_at: null,
          }
        : {
            status: 'opted_out',
            source: bookingDecline,
            opted_out_at: now,
          }),
  }
  const { data: inserted, error: insertError } = await db
    .from('sms_marketing_consents')
    .upsert(
      { customer_id: customerId, ...values },
      { onConflict: 'customer_id', ignoreDuplicates: true },
    )
    .select('customer_id')
  if (insertError) throw insertError
  if (inserted?.length) return

  const update = db
    .from('sms_marketing_consents')
    .update(values)
    .eq('customer_id', customerId)
  // Only a customer’s website opt-in can replace a booking decline.
  // STOP and manual opt-outs keep their source and take precedence.
  const { error } = await (phoneRequest
    ? update.eq('status', 'unknown').is('opted_out_at', null)
    : choice === 'yes'
      ? update.or(
          `and(status.neq.opted_out,opted_out_at.is.null),source.eq.${bookingDecline}`,
        )
      : update.neq('status', 'opted_out').is('opted_out_at', null))
  if (error) throw error
}
