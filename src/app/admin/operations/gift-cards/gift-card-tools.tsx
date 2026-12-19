'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

const DASHBOARD =
  'https://app.squareup.com/dashboard/gift-cards/electronic/configure'
const CURRENCY = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
})

export function GiftCardTools({
  url,
  canEdit,
}: {
  url: string | null
  canEdit: boolean
}) {
  const [orderUrl, setOrderUrl] = useState(url ?? '')
  const [active, setActive] = useState(Boolean(url))
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [number, setNumber] = useState('')
  const [checking, setChecking] = useState(false)
  const [balanceMessage, setBalanceMessage] = useState('')

  async function saveLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setSaveMessage('')
    try {
      const result = await fetch('/api/admin/gift-cards', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: orderUrl.trim() }),
      })
      const data = await result.json()
      if (!result.ok) throw new Error(data.error || 'Could not save the link.')
      setOrderUrl(data.url ?? '')
      setActive(Boolean(data.url))
      setSaveMessage(
        data.url ? 'Checkout link saved.' : 'Online purchasing link removed.',
      )
    } catch (error) {
      setSaveMessage(
        error instanceof Error ? error.message : 'Could not save the link.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function checkBalance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChecking(true)
    setBalanceMessage('')
    try {
      const result = await fetch('/api/admin/gift-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ number }),
      })
      const data = await result.json()
      if (!result.ok)
        throw new Error(data.error || 'Could not check the balance.')
      setBalanceMessage(
        `Card ending ${data.lastFour} · ${CURRENCY.format(data.balanceCents / 100)} available${data.state === 'ACTIVE' ? '' : ` · ${data.state.toLowerCase().replaceAll('_', ' ')}`}`,
      )
      setNumber('')
    } catch (error) {
      setBalanceMessage(
        error instanceof Error ? error.message : 'Could not check the balance.',
      )
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="gap-4 p-5">
        <h2 className="text-lg font-semibold">Sell gift cards</h2>
        <p className="text-muted-foreground text-sm">
          Enable digital gift cards in Square, upload the Sasquatch design, then
          paste the Square order link here. Square takes payment and emails the
          buyer or recipient a scannable gift card.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a href={DASHBOARD} target="_blank" rel="noreferrer">
              Square Gift Cards
            </a>
          </Button>
          <Button variant="outline" asChild>
            <a href="/gift-card-design.png" download>
              Download card design
            </a>
          </Button>
        </div>
        {canEdit ? (
          <form onSubmit={saveLink} className="space-y-2">
            <label htmlFor="gift-order-url" className="text-sm font-medium">
              Square eGift card order link
            </label>
            <Input
              id="gift-order-url"
              type="url"
              maxLength={512}
              placeholder="https://app.squareup.com/gift/…/order"
              value={orderUrl}
              onChange={(event) => setOrderUrl(event.target.value)}
            />
            <Button disabled={saving}>
              {saving ? 'Saving…' : 'Save link'}
            </Button>
            <p role="status" className="text-sm">
              {saveMessage}
            </p>
          </form>
        ) : null}
        {active ? (
          <Link
            href="/gift-cards"
            target="_blank"
            className="text-sm font-medium underline"
          >
            Open the public page to share its link
          </Link>
        ) : (
          <p className="text-muted-foreground text-sm">
            Online checkout is awaiting a Square order link.
          </p>
        )}
      </Card>
      <Card className="gap-4 p-5">
        <h2 className="text-lg font-semibold">Check a gift card</h2>
        <form onSubmit={checkBalance} className="space-y-2">
          <label htmlFor="gift-card-number" className="text-sm font-medium">
            16-digit gift card number
          </label>
          <Input
            id="gift-card-number"
            autoComplete="off"
            inputMode="numeric"
            maxLength={22}
            required
            value={number}
            onChange={(event) => setNumber(event.target.value)}
          />
          <Button disabled={checking || !number}>
            {checking ? 'Checking…' : 'Check balance'}
          </Button>
          <p role="status" className="text-sm">
            {balanceMessage}
          </p>
        </form>
        <h3 className="text-sm font-semibold">Redeem after the cleaning</h3>
        <p className="text-muted-foreground text-sm">
          In Square Point of Sale, ring up the final amount and add the gift
          card note shown on the Sightings invoice to the Square line item.
          Choose Gift Card and scan the code or type the number. If the gift
          covers part of the bill, collect the rest in the same Square sale.
        </p>
      </Card>
    </div>
  )
}
