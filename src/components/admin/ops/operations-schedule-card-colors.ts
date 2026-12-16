import {
  isLeadSourceKey,
  normalizeLeadSource,
  type LeadSourceKey,
} from '@/lib/lead-sources'
import type { Appointment } from './operations-schedule-types'

type LeadPalette = readonly [frame: string, header: string, body: string]
const aiDiscovery: LeadPalette = ['#9372bf', '#e9ddfa', '#f2eaff']
const printedMaterial: LeadPalette = ['#a68b55', '#f2e6cc', '#faf1dc']

const leadPalettes: Record<LeadSourceKey, LeadPalette> = {
  google_search: ['#4b86c1', '#b9ddff', '#dfefff'],
  google_lsa: ['#32939f', '#c4edf2', '#dff6f8'],
  nextdoor: ['#749b4e', '#e0efca', '#edf6dd'],
  facebook: ['#6273c4', '#dce3ff', '#e9edff'],
  instagram: ['#ba6594', '#f6daeb', '#fce8f2'],
  youtube: ['#c86a54', '#f9ded4', '#ffebe4'],
  yelp: ['#ba6471', '#f8dbe1', '#fde9ed'],
  chatgpt: aiDiscovery,
  gemini: aiDiscovery,
  claude: aiDiscovery,
  grok: aiDiscovery,
  perplexity: aiDiscovery,
  vehicle_wrap: printedMaterial,
  door_hanger: printedMaterial,
  business_card: printedMaterial,
  nfc_partner: ['#4f91aa', '#cfe9f3', '#e3f2f7'],
  referral: ['#c48949', '#fce1be', '#fff0db'],
  realtor_property_manager: ['#aa7661', '#f3ded2', '#f9ece2'],
  repeat_customer: ['#519b86', '#c9ebdf', '#dff4ec'],
  other: ['#a34fb3', '#efbaf1', '#f8e5fa'],
}

const office = '#fff4df'
const assistant = '#f1e8ff'
const harry = '#e2f4f5'
const voice = '#fceaf3'
const recurring = '#e5f4e7'
const bookingTints = new Map<string, string>([
  ['website', '#cfe4ff'],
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
  const [frame, header, body] = leadPalettes[leadKey]
  const booking =
    bookingTints.get(bookingKey(appointment.booking_channel)) ??
    bookingTints.get(bookingKey(appointment.source))
  return { frame, header, body, booking }
}
