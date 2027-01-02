'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { mitigationDemoPath } from '@/lib/tech/suggestions'
import { TechClockControl } from './tech-clock-control'
import { useTechSuggestionSettings } from './tech-suggestions'

export function TechNavigation({
  items,
  maintenanceDueCount,
  liveSettings,
}: {
  items: { href: string; label: string }[]
  maintenanceDueCount: number | null
  liveSettings: boolean
}) {
  const pathname = usePathname()
  const { compact_navigation: compact } =
    useTechSuggestionSettings(liveSettings)

  return (
    <nav
      aria-label="Tech Portal"
      className={`flex overflow-x-auto pb-1 ${compact ? 'mt-2 gap-1' : 'mt-3 gap-2'}`}
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.href === pathname ? 'page' : undefined}
          className={`relative shrink-0 rounded-full border border-white/10 bg-white/5 font-medium whitespace-nowrap text-slate-200 transition hover:border-emerald-400/40 hover:bg-emerald-400/10 hover:text-emerald-100 aria-[current=page]:border-emerald-400/40 ${compact ? 'px-2 py-1.5 text-xs' : 'px-3 py-1.5 text-sm'}`}
        >
          {item.label}
          {item.href === '/field/checkin' && maintenanceDueCount ? (
            <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-black">
              {maintenanceDueCount}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  )
}

export function TechPortalClock() {
  const pathname = usePathname()
  if (pathname === mitigationDemoPath) return null
  return <TechClockControl />
}
