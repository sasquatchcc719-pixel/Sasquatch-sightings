'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, ListChecks, Radio } from 'lucide-react'
import { harryCalendarPath } from '@/lib/harry/routine-calendar'
import { harryRulesPath } from '@/lib/harry/rules'
import { harryActivityPath } from '@/lib/harry/activity'
import styles from './routine-calendar/calendar.module.css'

const tabs = [
  { href: harryCalendarPath, title: 'Routine Calendar', Icon: CalendarDays },
  { href: harryRulesPath, title: 'Rules', Icon: ListChecks },
  { href: harryActivityPath, title: 'Activity', Icon: Radio },
]

export function HarryTabs() {
  const pathname = usePathname()
  return (
    <nav aria-label="Harry" className={styles.subnav}>
      {tabs.map(({ href, title, Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? 'page' : undefined}
        >
          <Icon size={16} aria-hidden="true" /> {title}
        </Link>
      ))}
    </nav>
  )
}
