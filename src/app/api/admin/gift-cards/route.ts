import { NextRequest, NextResponse } from 'next/server'
import { getUserWithRole } from '@/lib/auth'
import {
  GIFT_CARD_ORDER_URL_SETTING,
  parseSquareGiftCardOrderUrl,
} from '@/lib/payments/gift-card-settings'
import { lookupSquareGiftCard } from '@/lib/payments/square'
import { createAdminClient } from '@/supabase/server'

export async function PUT(request: NextRequest) {
  const { role } = await getUserWithRole()
  if (role !== 'owner' && role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  }

  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 415 })
  }

  const body = await request.json().catch(() => null)
  const entry: unknown = body?.url
  const url = parseSquareGiftCardOrderUrl(entry)
  if (!url && entry !== '') {
    return NextResponse.json(
      {
        error:
          'Enter the Square eGift card order link (squareup.com/gift/…/order).',
      },
      { status: 400 },
    )
  }

  const { error } = await createAdminClient().from('system_settings').upsert({
    key: GIFT_CARD_ORDER_URL_SETTING,
    value: { url },
    updated_at: new Date().toISOString(),
  })

  if (error) {
    return NextResponse.json(
      { error: 'Could not save the link.' },
      { status: 500 },
    )
  }
  return NextResponse.json({ url })
}

export async function POST(request: NextRequest) {
  const { role } = await getUserWithRole()
  if (role !== 'owner' && role !== 'admin' && role !== 'dispatcher') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
  }

  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return NextResponse.json({ error: 'Expected JSON.' }, { status: 415 })
  }

  const body = await request.json().catch(() => null)
  const number =
    typeof body?.number === 'string'
      ? body.number.trim().replace(/[ -]/g, '')
      : ''
  if (!/^\d{16}$/.test(number)) {
    return NextResponse.json(
      { error: 'Enter the 16-digit number from the gift card.' },
      { status: 400 },
    )
  }

  try {
    const card = await lookupSquareGiftCard(number)
    if (!card) {
      return NextResponse.json(
        { error: 'Square could not find that gift card.' },
        { status: 404 },
      )
    }
    return NextResponse.json(card, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json(
      {
        error:
          'Square balance lookup is unavailable. Check the card in Square Dashboard.',
      },
      { status: 502 },
    )
  }
}
