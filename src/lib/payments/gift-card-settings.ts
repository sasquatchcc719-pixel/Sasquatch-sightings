import type { SupabaseClient } from '@supabase/supabase-js'

export const GIFT_CARD_ORDER_URL_SETTING = 'square_gift_card_order_url'

export function parseSquareGiftCardOrderUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null
  try {
    const url = new URL(value.trim())
    if (
      (url.origin !== 'https://squareup.com' &&
        url.origin !== 'https://app.squareup.com') ||
      url.username ||
      url.password ||
      !/^\/gift\/[a-z0-9-]+\/order\/?$/i.test(url.pathname)
    ) {
      return null
    }
    return url.origin + url.pathname.replace(/\/$/, '')
  } catch {
    return null
  }
}

export async function readGiftCardOrderUrl(
  supabase: Pick<SupabaseClient, 'from'>,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', GIFT_CARD_ORDER_URL_SETTING)
    .maybeSingle()

  if (error) throw error
  return parseSquareGiftCardOrderUrl(data?.value?.url)
}
