import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { getUserWithRole } from '@/lib/auth'
import { readGiftCardOrderUrl } from '@/lib/payments/gift-card-settings'
import { createAdminClient } from '@/supabase/server'
import { GiftCardTools } from './gift-card-tools'

async function GiftCardOperations() {
  const { role } = await getUserWithRole()
  if (role !== 'owner' && role !== 'admin' && role !== 'dispatcher') notFound()

  const url = await readGiftCardOrderUrl(createAdminClient())
  return (
    <GiftCardTools url={url} canEdit={role === 'owner' || role === 'admin'} />
  )
}

export default function GiftCardOperationsPage() {
  return (
    <Suspense fallback={<p role="status">Loading gift cards…</p>}>
      <GiftCardOperations />
    </Suspense>
  )
}
