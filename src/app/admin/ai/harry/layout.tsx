import { redirect } from 'next/navigation'
import { HarryAvatar } from '@/components/admin/harry-avatar'
import { getUserWithRole } from '@/lib/auth'
import { HarryTabs } from './harry-tabs'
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
          <HarryAvatar className={styles.avatar} />
          <span>Harry</span>
        </div>
        <HarryTabs />
      </header>
      {children}
    </div>
  )
}
