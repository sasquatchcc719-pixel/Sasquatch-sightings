import type { Metadata } from 'next'
import Image from 'next/image'
import { connection } from 'next/server'
import { Suspense } from 'react'
import { ArrowUpRight, Phone } from 'lucide-react'
import { readGiftCardOrderUrl } from '@/lib/payments/gift-card-settings'
import { createAdminClient } from '@/supabase/server'
import giftCardDesign from '../../../public/gift-card-design.png'

export const metadata: Metadata = {
  title: 'Carpet Cleaning Gift Cards | Sasquatch Carpet Cleaning',
  description:
    'Give someone a fresh start with a digital gift card for Sasquatch Carpet Cleaning in the Colorado Springs area.',
  alternates: { canonical: '/gift-cards' },
  openGraph: {
    title: 'Give the gift of clean carpets',
    description: 'A digital gift card from Sasquatch Carpet Cleaning.',
    images: [{ url: giftCardDesign.src, width: 640, height: 400 }],
  },
}

async function GiftCardPurchase() {
  await connection()
  const orderUrl = await readGiftCardOrderUrl(createAdminClient()).catch(
    () => null,
  )

  return (
    <>
      {orderUrl ? (
        <a
          href={orderUrl}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#d9f49e] px-6 py-3 text-base font-semibold text-[#182613] transition hover:bg-[#ecffd1]"
        >
          Buy an eGift card
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </a>
      ) : (
        <a
          href="tel:+17192498791"
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#d9f49e] px-6 py-3 text-base font-semibold text-[#182613] transition hover:bg-[#ecffd1]"
        >
          <Phone aria-hidden="true" className="size-4" />
          Call about gift cards
        </a>
      )}
      <p className="mt-4 text-sm text-[#c1cdbb]">
        {orderUrl
          ? 'Choose the amount and email it now, schedule delivery, or send it to yourself to give in person.'
          : 'Online purchase is currently unavailable. Reach us at (719) 249-8791.'}
      </p>
    </>
  )
}

export default function GiftCardsPage() {
  return (
    <main className="min-h-dvh bg-[#152313] text-[#fbf7ea]">
      <div className="mx-auto max-w-6xl px-5 pt-8 pb-12 sm:px-10 lg:pt-14">
        <Image
          src="/sasquatch-logo.png"
          alt="Sasquatch Carpet Cleaning"
          width={154}
          height={65}
          className="h-auto w-[154px] rounded-lg bg-[#f4efdd] px-2.5 py-1"
          priority
        />
        <section className="mt-9 grid items-center gap-8 lg:mt-14 lg:grid-cols-[0.82fr_1fr] lg:gap-16">
          <div className="order-2 lg:order-1">
            <h1 className="max-w-lg text-5xl leading-[1.01] font-bold tracking-tight sm:text-6xl">
              Give the gift of clean carpets.
            </h1>
            <p className="mt-5 max-w-sm text-lg text-[#e2e9dc]">
              A Sasquatch gift card goes toward carpet cleaning in the Colorado
              Springs area. They choose when to book.
            </p>
            <div className="mt-7">
              <Suspense
                fallback={<p role="status">Loading purchase options…</p>}
              >
                <GiftCardPurchase />
              </Suspense>
            </div>
          </div>
          <div className="order-1 overflow-hidden rounded-3xl border border-white/15 shadow-2xl lg:order-2">
            <Image
              src={giftCardDesign}
              alt="Sasquatch Carpet Cleaning digital gift card"
              width={640}
              height={400}
              sizes="(max-width: 1023px) 92vw, 50vw"
              className="h-auto w-full"
              priority
            />
          </div>
        </section>
        <section
          aria-labelledby="redemption-heading"
          className="mt-11 max-w-3xl border-t border-white/15 pt-6 text-[#e2e9dc]"
        >
          <h2
            id="redemption-heading"
            className="text-lg font-semibold text-[#fbf7ea]"
          >
            Have a gift card?
          </h2>
          <p className="mt-2 text-sm leading-relaxed">
            Call or text{' '}
            <a href="tel:+17192498791" className="underline underline-offset-4">
              (719) 249-8791
            </a>{' '}
            to book. Show the QR code or give us the card number when you pay.
            Any unused balance stays on the card. Gift cards do not expire.
          </p>
        </section>
      </div>
    </main>
  )
}
