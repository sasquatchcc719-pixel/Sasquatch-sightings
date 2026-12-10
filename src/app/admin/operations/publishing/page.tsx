import { redirect } from 'next/navigation'
import { publishingPage } from '@/lib/publishing/shared'

export default async function OldPublishingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(await searchParams)) {
    for (const entry of Array.isArray(value) ? value : [value])
      if (entry !== undefined) query.append(name, entry)
  }
  redirect(query.size ? `${publishingPage}?${query}` : publishingPage)
}
