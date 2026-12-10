import Link from 'next/link'
import { Clapperboard, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { contentStudioPage } from '@/lib/daily-edit/studio-shared'
import { publishingPage } from '@/lib/publishing/shared'
import { ChannelPnlView } from '@/components/admin/marketing/ChannelPnlView'

export default function MarketingPage() {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-white">Marketing</h2>
        <p className="text-sm text-slate-400">
          What each lead source actually earns after ad spend and labor — so you
          can see which ones are worth the money.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href={contentStudioPage}>
            <Clapperboard aria-hidden="true" /> Content Studio
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={publishingPage}>
            <Send aria-hidden="true" /> Publishing Queue
          </Link>
        </Button>
      </div>
      <Link
        href="/admin/marketing/seo"
        className="inline-block text-sm text-sky-300"
      >
        Open SEO briefing →
      </Link>
      <ChannelPnlView />
    </div>
  )
}
