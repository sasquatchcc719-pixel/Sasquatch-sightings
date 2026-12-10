import { redirect } from 'next/navigation'
import {
  contentStudioPage,
  editSelection,
} from '@/lib/daily-edit/studio-shared'

export default async function OldMusicLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>
}) {
  const selection = editSelection.safeParse(await searchParams)
  redirect(
    `${contentStudioPage}/music${selection.success ? `?date=${selection.data.date}` : ''}`,
  )
}
