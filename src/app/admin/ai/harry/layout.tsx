import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Bot, CalendarDays } from 'lucide-react'
import { getUserWithRole } from '@/lib/auth'
import { harryCalendarPath } from '@/lib/harry/routine-calendar'
import styles from './routine-calendar/calendar.module.css'

export default async function HarryLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { user, role } = await getUserWithRole()
  if (!user || role !== 'owner') redirect('/admin')

  return (
    <div className={styles.shell}>
      <header className={styles.harryHeader}>
        <div className={styles.identity}>
          <span className={styles.avatar}>
            <Bot aria-hidden="true" size={22} />
          </span>
          <span>Harry</span>
        </div>
        <nav aria-label="Harry" className={styles.subnav}>
          <Link href={harryCalendarPath} aria-current="page">
            <CalendarDays aria-hidden="true" size={16} /> Routine Calendar
          </Link>
        </nav>
      </header>
      {children}
    </div>
  )
}
