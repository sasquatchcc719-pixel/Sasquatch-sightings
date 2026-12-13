import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { normalizeFillPhone } from '@/lib/ops/tomorrow-fill-rules'
import {
  recordCustomerSmsOptIns,
  reviewCustomerSmsOptIns,
  SMS_OPT_IN_BATCH_SIZE,
  SMS_OPT_IN_REPLY,
  smsOptInSidPattern,
} from '@/lib/ops/customer-sms-opt-ins'
import { createAdminClient } from '@/supabase/server'

const recordInput = z.strictObject({
  messageSids: z
    .array(z.string().regex(smsOptInSidPattern))
    .min(1)
    .max(SMS_OPT_IN_BATCH_SIZE),
})

async function activeOwner() {
  try {
    const access = await requireAnyRole(['owner'])
    return access.role === 'owner' && access.staff?.is_active ? access : null
  } catch {
    return null
  }
}

function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

export async function GET() {
  if (!(await activeOwner()))
    return privateJson({ error: 'Owner access is required.' }, 403)
  const phone = normalizeFillPhone(process.env.TWILIO_PHONE_NUMBER)
  if (!phone)
    return privateJson(
      { error: 'The business texting number is unavailable.' },
      503,
    )
  try {
    const records = await reviewCustomerSmsOptIns(createAdminClient(), phone)
    return privateJson({
      phone,
      reply: SMS_OPT_IN_REPLY,
      total: records.length,
      candidates: records
        .slice(0, SMS_OPT_IN_BATCH_SIZE)
        .map(({ sid, name, phone, receivedAt }) => ({
          sid,
          name,
          phoneEnding: phone.slice(-4),
          receivedAt,
        })),
    })
  } catch {
    return privateJson(
      { error: 'Verified opt-in replies could not be loaded.' },
      503,
    )
  }
}

export async function POST(request: NextRequest) {
  const owner = await activeOwner()
  if (!owner) return privateJson({ error: 'Owner access is required.' }, 403)
  const phone = normalizeFillPhone(process.env.TWILIO_PHONE_NUMBER)
  if (!phone)
    return privateJson(
      { error: 'The business texting number is unavailable.' },
      503,
    )

  if (
    request.headers.get('content-type')?.split(';')[0].trim() !==
    'application/json'
  )
    return privateJson({ error: 'Send reviewed replies as JSON.' }, 415)
  const input = recordInput.safeParse(
    await request.json().catch(() => undefined),
  )
  if (!input.success)
    return privateJson(
      { error: 'Review valid customer replies before recording.' },
      400,
    )
  const selected = new Set(input.data.messageSids)
  if (selected.size !== input.data.messageSids.length)
    return privateJson({ error: 'Review each consent reply once.' }, 400)

  try {
    const db = createAdminClient()
    const candidates = (await reviewCustomerSmsOptIns(db, phone)).filter(
      ({ sid }) => selected.has(sid),
    )
    if (candidates.length !== selected.size)
      return privateJson(
        {
          error:
            'The eligible replies changed. Refresh the list and review it again.',
        },
        409,
      )
    await recordCustomerSmsOptIns(db, owner.id, candidates)
    return privateJson({ recorded: candidates.length })
  } catch {
    return privateJson(
      {
        error:
          'The opt-ins could not be recorded. Refresh the list and review it again.',
      },
      409,
    )
  }
}
