export const smsOptInMethods = {
  text_reply: 'Customer text reply',
  signed_form: 'Signed form',
  web_signup: 'Web signup',
  written_agreement: 'Other written agreement',
} as const

export type SmsOptInMethod = keyof typeof smsOptInMethods
export type CustomerSmsStatus = 'unknown' | 'opted_in' | 'opted_out'

export type ManualSmsStatusChange =
  | { status: 'opted_out'; phone: string }
  | {
      status: 'opted_in'
      phone: string
      method: SmsOptInMethod
      consentDate: string
      evidence: string
      agreement: string
      confirmed: true
    }

export const customerSmsStatusLabels = {
  unknown: 'No status',
  opted_in: 'Opted in',
  opted_out: 'Opted out',
} as const satisfies Record<CustomerSmsStatus, string>

/** The export timestamp records when the provider reported the preference. */
export function indexHousecallSmsOptIns(
  rows: Record<string, unknown>[],
  now: Date,
): Map<string, string> {
  const optIns = new Map<string, string>()
  for (const row of rows) {
    const observedAt = row.export_observed_at
    if (
      typeof row.customer_id !== 'string' ||
      typeof row.phone !== 'string' ||
      !/^\+1[0-9]{10}$/.test(row.phone) ||
      typeof observedAt !== 'string' ||
      !(Date.parse(observedAt) <= now.getTime())
    )
      continue
    const key = `${row.customer_id}:${row.phone}`
    const previous = optIns.get(key)
    if (!previous || Date.parse(observedAt) > Date.parse(previous))
      optIns.set(key, observedAt)
  }
  return optIns
}
