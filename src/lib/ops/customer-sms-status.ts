export const smsOptInMethods = {
  text_reply: 'Customer text reply',
  signed_form: 'Signed form',
  web_signup: 'Web signup',
  written_agreement: 'Other written agreement',
} as const

export type SmsOptInMethod = keyof typeof smsOptInMethods
export type CustomerSmsStatus = 'unknown' | 'opted_in' | 'opted_out'
export type CustomerSmsFilter = CustomerSmsStatus | 'housecall_pro_history'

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
