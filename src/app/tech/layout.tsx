import { redirect } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { getTechSuggestionAccess } from '@/lib/tech/suggestions-server'
import { mitigationDemoPath } from '@/lib/tech/suggestions'
import {
  TechNavigation,
  TechPortalClock,
} from '@/components/tech/tech-navigation'
import { TechSuggestionButton } from '@/components/tech/tech-suggestions'
import { createAdminClient } from '@/supabase/server'
import { AuthButton } from '@/components/auth-button'
import { SquarePaymentPushSetup } from '@/components/tech/square-payment-push-setup'

const techNavItems = [
  { href: '/tech', label: 'Jobs' },
  { href: '/field/checkin', label: '⚙️ Gears' },
  { href: '/tech/vehicle-help', label: 'Vehicle Help' },
  { href: '/tech/receipts', label: 'Receipts' },
  { href: '/tech/profile', label: 'Profile' },
  { href: '/field/canvass', label: '🚶 Canvassing' },
  { href: '/field/foreman', label: '🧠 Brain' },
  { href: '/field/inventory', label: '📦 Inventory' },
]

export default async function TechLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { user, role, canSuggest, canReview } = await getTechSuggestionAccess()

  if (!user) redirect('/auth/login')
  if (
    !role ||
    role === 'partner' ||
    role === 'marketing' ||
    role === 'dispatcher'
  ) {
    redirect('/admin')
  }

  const { count: maintenanceDueCount } = await createAdminClient()
    .from('maintenance_tasks')
    .select('id', { count: 'exact', head: true })
    .in('status', ['unassigned', 'scheduled'])

  const oneSignalAppId =
    process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID || process.env.ONESIGNAL_APP_ID

  return (
    <main className="dark min-h-screen bg-slate-950 pb-32 text-slate-50 scheme-dark print:min-h-0 print:bg-white print:pb-0">
      <div className="mx-auto flex min-h-screen w-full max-w-3xl flex-col print:min-h-0">
        <header
          data-tech-header
          className="sticky top-0 z-20 border-b border-white/10 bg-slate-950/90 px-4 py-3 backdrop-blur print:hidden"
        >
          <div className="flex items-center justify-between gap-4">
            <Link
              href="/tech"
              className="flex items-center gap-2 font-semibold"
            >
              <Image
                src="/vector6-no-background.svg"
                alt="Sasquatch"
                width={32}
                height={32}
              />
              <span>Tech Portal</span>
            </Link>
            <div className="flex items-center gap-1">
              {canSuggest && <TechSuggestionButton />}
              <AuthButton />
            </div>
          </div>
          <TechNavigation
            items={
              canSuggest || canReview
                ? [
                    techNavItems[0],
                    { href: mitigationDemoPath, label: 'Mitigation Demo' },
                    ...techNavItems.slice(1),
                  ]
                : techNavItems
            }
            maintenanceDueCount={maintenanceDueCount}
            liveSettings={canSuggest}
          />
        </header>
        <div className="flex-1 px-4 py-5 print:p-0">
          {role === 'tech' && oneSignalAppId ? (
            <SquarePaymentPushSetup
              appId={oneSignalAppId}
              externalId={user.id}
            />
          ) : null}
          {children}
        </div>
      </div>
      <TechPortalClock />
    </main>
  )
}
