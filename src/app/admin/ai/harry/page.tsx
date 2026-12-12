import { redirect } from 'next/navigation'
import { harryCalendarPath } from '@/lib/harry/routine-calendar'

export default function HarryPage() {
  redirect(harryCalendarPath)
}
