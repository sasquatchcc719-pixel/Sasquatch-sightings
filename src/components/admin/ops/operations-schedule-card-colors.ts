import {
  isLeadSourceKey,
  normalizeLeadSource,
  type LeadSourceKey,
} from '@/lib/lead-sources'
import type { Appointment } from './operations-schedule-types'

type LeadAccent = readonly [frame: string, header: string]
const aiDiscovery: LeadAccent = ['#9372bf', '#e9ddfa']
const printedMaterial: LeadAccent = ['#a68b55', '#f2e6cc']

const leadAccents: Record<LeadSourceKey, LeadAccent> = {
  google_search: ['#4b86c1', '#cfe6ff'],
  google_lsa: ['#32939f', '#c4edf2'],
  nextdoor: ['#749b4e', '#e0efca'],
  facebook: ['#6273c4', '#dce3ff'],
  instagram: ['#ba6594', '#f6daeb'],
  youtube: ['#c86a54', '#f9ded4'],
  yelp: ['#ba6471', '#f8dbe1'],
  chatgpt: aiDiscovery,
  gemini: aiDiscovery,
  claude: aiDiscovery,
  grok: aiDiscovery,
  perplexity: aiDiscovery,
  vehicle_wrap: printedMaterial,
  door_hanger: printedMaterial,
  business_card: printedMaterial,
  nfc_partner: ['#4f91aa', '#cfe9f3'],
  referral: ['#c48949', '#fce1be'],
  realtor_property_manager: ['#aa7661', '#f3ded2'],
  repeat_customer: ['#519b86', '#c9ebdf'],
  other: ['#9aaabc', '#e5ebf3'],
}

const office = '#fff4df'
const assistant = '#f1e8ff'
const harry = '#e2f4f5'
const voice = '#fceaf3'
const recurring = '#e5f4e7'
const bookingSurfaces = new Map<string, string>([
  ['website', '#e8f2ff'],
  ['admin', office],
  ['internal', office],
  ['manual', office],
  ['owner', office],
  ['dispatcher', office],
  ['phone', office],
  ['ai_agent', assistant],
  ['scout', assistant],
  ['sms_harry', harry],
  ['harry', harry],
  ['retell_rabecca', voice],
  ['rabecca', voice],
  ['recurring', recurring],
  ['recurring_generation', recurring],
  ['lsa_sms', '#edf4d7'],
  ['tomorrow_fill_sms', '#fff0d2'],
  ['business_card', '#f7efdd'],
])

function bookingKey(value: string | null | undefined): string {
  return (
    value
      ?.trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_') ?? ''
  )
}

export function getScheduleCardColors(
  appointment: Pick<
    Appointment,
    'lead_source_key' | 'booking_channel' | 'source'
  >,
  leadLabel: string | null,
) {
  const storedKey = appointment.lead_source_key
  const leadKey =
    storedKey && isLeadSourceKey(storedKey)
      ? storedKey
      : normalizeLeadSource(leadLabel).source_key
  const [frame, header] = leadAccents[leadKey]
  const body =
    bookingSurfaces.get(bookingKey(appointment.booking_channel)) ??
    bookingSurfaces.get(bookingKey(appointment.source)) ??
    '#f8fafc'
  return { frame, header, body }
}
