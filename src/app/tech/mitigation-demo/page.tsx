import { notFound } from 'next/navigation'
import { MitigationDemoInvoice } from '@/components/tech/mitigation-demo-invoice'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'

export const metadata = { title: 'Water Mitigation Demo | Sasquatch Sightings' }

export default async function MitigationDemoPage() {
  const { canSuggest, canReview } = await getTechSuggestionAccess()
  if (!canSuggest && !canReview) notFound()

  return <MitigationDemoInvoice />
}
