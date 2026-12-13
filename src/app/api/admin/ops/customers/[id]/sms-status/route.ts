import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { updateCustomerSmsStatus } from '@/lib/ops/customer-sms-opt-ins'
import {
  smsOptInMethods,
  type SmsOptInMethod,
} from '@/lib/ops/customer-sms-status'
import { normalizeFillPhone } from '@/lib/ops/tomorrow-fill-rules'
import { createAdminClient } from '@/supabase/server'

const phone = z
  .string()
  .trim()
  .max(32)
  .refine((value) => Boolean(normalizeFillPhone(value)))
const methods = Object.keys(smsOptInMethods) as [
  SmsOptInMethod,
  ...SmsOptInMethod[],
]
const body = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('opted_out'), phone }),
  z.strictObject({
    status: z.literal('opted_in'),
    phone,
    method: z.enum(methods),
    consentDate: z.iso.date(),
    evidence: z.string().trim().min(1).max(400),
    agreement: z.string().trim().min(1).max(4000),
    confirmed: z.literal(true),
  }),
])

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const owner = await requireAnyRole(['owner']).catch(() => null)
  if (owner?.role !== 'owner' || !owner.staff?.is_active)
    return NextResponse.json(
      { error: 'Owner access is required.' },
      { status: 403 },
    )
  if (
    request.headers.get('content-type')?.split(';')[0].trim() !==
    'application/json'
  )
    return NextResponse.json(
      { error: 'Send the reviewed status as JSON.' },
      { status: 415 },
    )

  const id = z.uuid().safeParse((await params).id)
  const change = body.safeParse(await request.json().catch(() => undefined))
  if (!id.success || !change.success)
    return NextResponse.json(
      { error: 'Review the customer and required consent details.' },
      { status: 400 },
    )
  try {
    const result = await updateCustomerSmsStatus(
      createAdminClient(),
      owner.id,
      id.data,
      change.data,
    )
    return result.ok
      ? NextResponse.json({ status: result.status })
      : NextResponse.json({ error: result.error }, { status: result.status })
  } catch {
    return NextResponse.json(
      { error: 'The SMS status could not be recorded. Refresh and try again.' },
      { status: 409 },
    )
  }
}
