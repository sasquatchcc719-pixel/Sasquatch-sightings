/**
 * Post-job backup for the invoice cleaning-reminder buttons.
 *
 * Staff still get the first chance to set 3 / 6 / 12 months at close-out. If
 * they do not, this engine asks the customer in a separate SMS at least 30
 * minutes after the review request. No reply means no reminder.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { isBlacklisted } from '@/lib/blacklist'
import { opsPhoneLookupVariants } from '@/lib/ops/phone'
import { isWarrantyAppointment } from '@/lib/ops/warranty-appointment'
import { sendCustomerSMSWithResult } from '@/lib/twilio'
import {
  CleaningReminderAlreadySetError,
  isValidInterval,
  isWithinSendWindow,
  setCleaningReminder,
  type ReminderCustomer,
  type ReminderInterval,
} from '@/lib/ops/cleaning-reminders'

export const CLEANING_REMINDER_PROMPT_DELAY_MINUTES = 30
const LOOKBACK_HOURS = 48
const REPLY_WINDOW_DAYS = 7
const SEND_BATCH_LIMIT = 10

type PromptCustomer = ReminderCustomer & {
  business_name: string | null
}

export type CleaningReminderPromptReply =
  | { kind: 'interval'; months: ReminderInterval }
  | { kind: 'decline' }
  | { kind: 'clarify' }

function firstName(
  customer: Pick<ReminderCustomer, 'first_name' | 'full_name'>,
): string {
  return (
    customer.first_name ||
    customer.full_name?.split(/\s+/)[0] ||
    ''
  ).trim()
}

export function buildCleaningReminderPromptMessage(
  customer: Pick<ReminderCustomer, 'first_name' | 'full_name'>,
): string {
  const first = firstName(customer)
  const greeting = first
    ? `Hi ${first}, one quick question:`
    : 'One quick question:'
  return (
    `${greeting} would you like us to remind you when it may be time for another ` +
    `cleaning? This is only a reminder - no appointment will be booked, and ` +
    `there is absolutely no obligation to schedule. Reply 3, 6, or 12 for the ` +
    `number of months, tell us in your own words, or reply NO THANKS for no reminder.`
  )
}

export function buildCleaningReminderDeclinedMessage(): string {
  return 'No problem - no cleaning reminder has been set.'
}

const monthNames: Record<string, ReminderInterval> = {
  three: 3,
  six: 6,
  twelve: 12,
}

const reminderRequest =
  /^(?:(?:can|could|would) you |i(?: would|'d) (?:like|love) (?:(?:you )?to )?)?(?:remind me|(?:send|text|set|give)(?: me)? (?:a |the )?(?:cleaning )?reminder|(?:a |the )?(?:cleaning )?reminder)\b/
const durationRange =
  /^(?:\d+|three|six|twelve)\s*(?:-|–|\/|or |to )\s*(?:\d+|three|six|twelve)(?:\s+months?)?$/
const duration =
  /^(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:a )?couple of|(?:a )?few|some|several)[ -]+(days?|weeks?|months?|years?)\b/

export function parseCleaningReminderPromptReply(
  message: string,
): CleaningReminderPromptReply | null {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[,.!]+(?=\s|$)/g, ' ')
    .replace(/\?+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^please\s+|\s+please$/g, '')

  if (
    /^(?:no(?: thanks| thank you| (?:cleaning )?reminder)?|none|not now|(?:don't|do not) remind me)(?: please| thanks| thank you)?$/.test(
      normalized,
    )
  ) {
    return { kind: 'decline' }
  }

  const affirmative = /^(?:yes|yeah|yep|sure|absolutely|okay|ok|let's do)[\s-]+/
  const answer = normalized.replace(affirmative, '').replace(/^please /, '')
  const request = answer.match(reminderRequest)?.[0]
  const timing = (
    request ? answer.slice(request.length).trim() : answer
  ).replace(/^please /, '')
  const uncertain = /^(?:maybe|possibly|probably|i think|how about)\b/.test(
    timing,
  )
  const value = timing
    .replace(/^(?:maybe|possibly|probably|i think|how about) /, '')
    .replace(/^(?:in |after )?(?:about |around |roughly |approximately )?/, '')
  const match = value.match(duration)
  const bareMonths = monthNames[value] ?? Number(value)
  const bare = /^(?:\d+|three|six|twelve)$/.test(value)
  if (durationRange.test(value)) return { kind: 'clarify' }
  if (!match && !bare) {
    return request && /^(?:please|later|sometime|next year)?$/.test(timing)
      ? { kind: 'clarify' }
      : null
  }

  const tail = match
    ? value
        .slice(match[0].length)
        .trim()
        .replace(/^from now(?: |$)/, '')
    : ''
  const singleChoice =
    /^(?:please|thanks|thank you|would be (?:great|good|perfect|fine)|(?:works?|is fine)(?: for me)?|sounds (?:great|good|perfect|fine))?$/.test(
      tail,
    )
  if (!singleChoice) {
    return request || /^(?:or\b|and\b|to\b|\/|-)/.test(tail)
      ? { kind: 'clarify' }
      : null
  }

  const [, quantity, unit] = match ?? []
  const months = unit?.startsWith('month')
    ? (monthNames[quantity] ?? Number(quantity))
    : unit?.startsWith('year') && /^(?:1|a|one)$/.test(quantity)
      ? 12
      : bare
        ? bareMonths
        : NaN
  const question =
    /\?\s*$/.test(message) && !request?.match(/^(?:can|could|would) you /)
  return !uncertain && !question && isValidInterval(months)
    ? { kind: 'interval', months }
    : { kind: 'clarify' }
}

export function cleaningReminderPromptTime(anchor: string | Date): Date {
  const anchorMs =
    anchor instanceof Date ? anchor.getTime() : Date.parse(String(anchor))
  const base = Number.isFinite(anchorMs) ? anchorMs : Date.now()
  return new Date(base + CLEANING_REMINDER_PROMPT_DELAY_MINUTES * 60_000)
}

function promptTime(completedAt: string): string {
  return cleaningReminderPromptTime(completedAt).toISOString()
}

export function cleaningReminderPromptReviewWait(
  reviewRequest: { status: string; sent_at: string | null } | null,
  now: Date,
): Date | null {
  if (reviewRequest?.status === 'pending') {
    return new Date(now.getTime() + 5 * 60_000)
  }
  if (reviewRequest?.status !== 'sent' || !reviewRequest.sent_at) return null

  const earliestSend = cleaningReminderPromptTime(reviewRequest.sent_at)
  return earliestSend > now ? earliestSend : null
}

/** Queue one durable prompt decision for each newly completed appointment. */
export async function enqueueCleaningReminderPrompts(
  supabase: SupabaseClient,
): Promise<{ queued: number; skipped: number }> {
  const lookbackIso = new Date(
    Date.now() - LOOKBACK_HOURS * 60 * 60 * 1000,
  ).toISOString()
  const { data: completed, error } = await supabase
    .from('ops_appointments')
    .select(
      `
      id,
      customer_id,
      completed_at,
      kind,
      visit_type,
      service_concern_id,
      ops_appointment_line_items (
        name_snapshot,
        service_catalog_items (slug)
      )
    `,
    )
    .eq('status', 'completed')
    .gte('completed_at', lookbackIso)
    .order('completed_at', { ascending: true })
  if (error) throw error
  if (!completed?.length) return { queued: 0, skipped: 0 }

  const appointmentIds = completed.map((appointment) => appointment.id)
  const [{ data: existingPrompts }, { data: existingReminders }] =
    await Promise.all([
      supabase
        .from('cleaning_reminder_prompts')
        .select('appointment_id')
        .in('appointment_id', appointmentIds),
      supabase
        .from('cleaning_reminders')
        .select('appointment_id')
        .in('appointment_id', appointmentIds)
        .eq('status', 'pending'),
    ])
  const alreadyConsidered = new Set(
    (existingPrompts || []).map((row) => row.appointment_id),
  )
  const staffSetReminder = new Set(
    (existingReminders || []).map((row) => row.appointment_id),
  )

  let queued = 0
  let skipped = 0

  for (const appointment of completed) {
    if (alreadyConsidered.has(appointment.id)) continue

    const insertSkipped = async (reason: string) => {
      const { error: insertError } = await supabase
        .from('cleaning_reminder_prompts')
        .insert({
          appointment_id: appointment.id,
          customer_id: appointment.customer_id,
          status: 'skipped',
          skip_reason: reason,
          scheduled_for: promptTime(String(appointment.completed_at)),
        })
      if (insertError) {
        console.error(
          `[cleaning-reminder-prompts] skip insert failed for ${appointment.id}:`,
          insertError,
        )
        return
      }
      skipped += 1
    }

    if (!appointment.customer_id) {
      await insertSkipped('no customer on appointment')
      continue
    }
    if (appointment.kind !== 'service') {
      await insertSkipped('not a residential service job')
      continue
    }
    if (isWarrantyAppointment(appointment)) {
      await insertSkipped('warranty follow-up')
      continue
    }
    if (staffSetReminder.has(appointment.id)) {
      await insertSkipped('reminder already set from invoice')
      continue
    }

    const { data: customer } = await supabase
      .from('ops_customers')
      .select('id, first_name, full_name, business_name, phone')
      .eq('id', appointment.customer_id)
      .maybeSingle<PromptCustomer>()
    if (!customer?.phone) {
      await insertSkipped('customer has no phone number')
      continue
    }
    if (customer.business_name?.trim()) {
      await insertSkipped('commercial customer')
      continue
    }
    if (await isBlacklisted(customer.phone)) {
      await insertSkipped('blacklisted')
      continue
    }

    const { error: insertError } = await supabase
      .from('cleaning_reminder_prompts')
      .insert({
        appointment_id: appointment.id,
        customer_id: customer.id,
        phone: customer.phone,
        status: 'pending',
        scheduled_for: promptTime(String(appointment.completed_at)),
      })
    if (insertError) {
      console.error(
        `[cleaning-reminder-prompts] enqueue failed for ${appointment.id}:`,
        insertError,
      )
      continue
    }
    queued += 1
  }

  return { queued, skipped }
}

/** Send due prompts, preserving at least 30 minutes after a sent review ask. */
export async function processDueCleaningReminderPrompts(
  supabase: SupabaseClient,
  options: {
    now?: Date
    sendSms?: (
      phone: string,
      message: string,
      customerId: string,
    ) => Promise<unknown>
  } = {},
): Promise<{
  sent: number
  failed: number
  skipped: number
  waiting: number
  deferred: boolean
}> {
  const now = options.now ?? new Date()
  if (!isWithinSendWindow(now)) {
    return { sent: 0, failed: 0, skipped: 0, waiting: 0, deferred: true }
  }
  const sendSms =
    options.sendSms ??
    ((phone: string, message: string, customerId: string) =>
      sendCustomerSMSWithResult(
        phone,
        message,
        undefined,
        'cleaning_reminder_prompt',
        undefined,
        { customerId },
      ))

  const { data: due, error } = await supabase
    .from('cleaning_reminder_prompts')
    .select('id, appointment_id, customer_id, phone')
    .eq('status', 'pending')
    .lte('scheduled_for', now.toISOString())
    .order('scheduled_for', { ascending: true })
    .limit(SEND_BATCH_LIMIT)
  if (error) throw error
  if (!due?.length) {
    return { sent: 0, failed: 0, skipped: 0, waiting: 0, deferred: false }
  }

  let sent = 0
  let failed = 0
  let skipped = 0
  let waiting = 0

  const updatePrompt = async (id: string, values: Record<string, unknown>) => {
    await supabase
      .from('cleaning_reminder_prompts')
      .update({ ...values, updated_at: now.toISOString() })
      .eq('id', id)
  }
  const markSkipped = async (id: string, reason: string) => {
    await updatePrompt(id, { status: 'skipped', skip_reason: reason })
    skipped += 1
  }

  for (const prompt of due) {
    const { data: reminder } = await supabase
      .from('cleaning_reminders')
      .select('id')
      .eq('appointment_id', prompt.appointment_id)
      .eq('status', 'pending')
      .limit(1)
      .maybeSingle()
    if (reminder) {
      await markSkipped(prompt.id, 'reminder set before backup text')
      continue
    }

    const { data: reviewRequest } = await supabase
      .from('review_requests')
      .select('status, sent_at')
      .eq('appointment_id', prompt.appointment_id)
      .maybeSingle()
    const waitUntil = cleaningReminderPromptReviewWait(reviewRequest, now)
    if (waitUntil) {
      await updatePrompt(prompt.id, {
        scheduled_for: waitUntil.toISOString(),
      })
      waiting += 1
      continue
    }

    const { data: customer } = await supabase
      .from('ops_customers')
      .select('id, first_name, full_name, business_name, phone')
      .eq('id', prompt.customer_id)
      .maybeSingle<PromptCustomer>()
    const phone = customer?.phone || prompt.phone
    if (!customer || !phone) {
      await markSkipped(prompt.id, 'no phone at send time')
      continue
    }
    if (customer.business_name?.trim()) {
      await markSkipped(prompt.id, 'commercial customer at send time')
      continue
    }
    if (await isBlacklisted(phone)) {
      await markSkipped(prompt.id, 'blacklisted at send time')
      continue
    }

    const message = buildCleaningReminderPromptMessage(customer)
    try {
      await sendSms(phone, message, customer.id)
      await updatePrompt(prompt.id, {
        status: 'sent',
        sent_at: now.toISOString(),
        phone,
        message,
      })
      sent += 1
    } catch (sendError) {
      await updatePrompt(prompt.id, {
        status: 'failed',
        skip_reason:
          sendError instanceof Error ? sendError.message : 'send failed',
      })
      failed += 1
    }
  }

  return { sent, failed, skipped, waiting, deferred: false }
}

/** Resolve a recent post-job prompt, leaving other messages in the normal inbox. */
export async function handleCleaningReminderPromptReply(
  supabase: SupabaseClient,
  params: {
    phone: string
    message: string
    inboundMessageSid: string
    customerId?: string | null
    fromNumber?: string | null
    optedOut?: boolean
    now?: Date
  },
): Promise<{
  handled: boolean
  outcome?: 'accepted' | 'declined' | 'clarify'
}> {
  const choice = params.optedOut
    ? { kind: 'decline' as const }
    : parseCleaningReminderPromptReply(params.message)
  if (!choice) return { handled: false }

  const now = params.now ?? new Date()
  const variants = opsPhoneLookupVariants(params.phone)
  if (variants.length === 0) return { handled: false }
  const replyCutoff = new Date(
    now.getTime() - REPLY_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString()
  const { data: prompt, error } = await supabase
    .from('cleaning_reminder_prompts')
    .select(
      'id, appointment_id, customer_id, phone, status, inbound_message_sid, response_text',
    )
    .in('phone', variants)
    .gte('sent_at', replyCutoff)
    .lte('sent_at', now.toISOString())
    .order('sent_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  if (
    prompt?.status !== 'sent' ||
    !prompt.customer_id ||
    (params.customerId && params.customerId !== prompt.customer_id)
  )
    return { handled: false }

  if (!params.optedOut) {
    const { data: reminder, error: reminderError } = await supabase
      .from('cleaning_reminders')
      .select('id')
      .eq('appointment_id', prompt.appointment_id)
      .eq('status', 'pending')
      .maybeSingle()
    if (reminderError) throw reminderError
    if (reminder) return { handled: false }
  }

  const response = {
    inbound_message_sid: params.inboundMessageSid,
    response_text: params.message,
    updated_at: now.toISOString(),
  }
  if (choice.kind === 'clarify') {
    // Claim the internal review notice once. The same prompt still accepts a
    // clear answer within its original reply window.
    const { data, error: updateError } = await supabase
      .from('cleaning_reminder_prompts')
      .update(response)
      .eq('id', prompt.id)
      .eq('status', 'sent')
      .is('inbound_message_sid', null)
      .select('id')
      .maybeSingle()
    if (updateError) throw updateError
    return data ? { handled: true, outcome: 'clarify' } : { handled: false }
  }

  const status = choice.kind === 'decline' ? 'declined' : 'accepted'
  const { data: claimed, error: claimError } = await supabase
    .from('cleaning_reminder_prompts')
    .update({
      ...response,
      status,
      responded_at: now.toISOString(),
      selected_interval_months:
        choice.kind === 'interval' ? choice.months : null,
    })
    .eq('id', prompt.id)
    .eq('status', 'sent')
    .select('id')
    .maybeSingle()
  if (claimError) throw claimError
  if (!claimed) return { handled: false }

  if (choice.kind === 'decline') {
    if (!params.optedOut) {
      await sendCustomerSMSWithResult(
        prompt.phone || params.phone,
        buildCleaningReminderDeclinedMessage(),
        undefined,
        'cleaning_reminder_declined',
        params.fromNumber || undefined,
        { customerId: prompt.customer_id },
      )
    }
    return { handled: true, outcome: 'declined' }
  }

  try {
    await setCleaningReminder(supabase, {
      appointmentId: prompt.appointment_id,
      months: choice.months,
      source: 'customer_sms',
      now,
      sendSms: (phone, message) =>
        sendCustomerSMSWithResult(
          phone,
          message,
          undefined,
          'cleaning_reminder_confirmation',
          params.fromNumber || undefined,
          { customerId: prompt.customer_id },
        ),
    })
  } catch (error) {
    const { error: restoreError } = await supabase
      .from('cleaning_reminder_prompts')
      .update({
        status: 'sent',
        responded_at: null,
        selected_interval_months: null,
        inbound_message_sid: prompt.inbound_message_sid,
        response_text: prompt.response_text,
      })
      .eq('id', prompt.id)
      .eq('inbound_message_sid', params.inboundMessageSid)
    if (restoreError) throw restoreError
    if (error instanceof CleaningReminderAlreadySetError)
      return { handled: false }
    throw error
  }
  return { handled: true, outcome: 'accepted' }
}
