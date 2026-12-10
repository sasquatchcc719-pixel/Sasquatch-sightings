import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { editSelection, studioUrl } from '@/lib/daily-edit/studio-shared'
import { requireAnyRole } from '@/lib/auth'
import { MusicPreviewList } from '@/components/admin/ops/daily-edit-music-library'
import { loadMusicPreviews } from '@/lib/daily-edit/music-previews'
import { DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'

export default async function MusicLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; project?: string }>
}) {
  await requireAnyRole([...DAILY_EDIT_ROLES])
  const selection = editSelection.safeParse(await searchParams)
  const back = studioUrl(selection.success ? selection.data : undefined)
  const tracks = await loadMusicPreviews().catch(() => [])

  return (
    <main className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <header>
        <Link
          href={back}
          className="text-muted-foreground mb-2 inline-flex items-center gap-1.5 text-sm hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Content draft
        </Link>
        <h1 className="text-2xl font-bold">Music library</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Play any track and scrub to the section you want to hear.
        </p>
      </header>
      {tracks.length ? (
        <MusicPreviewList tracks={tracks} />
      ) : (
        <p className="text-muted-foreground text-sm">
          The music library is unavailable.
        </p>
      )}
    </main>
  )
}
