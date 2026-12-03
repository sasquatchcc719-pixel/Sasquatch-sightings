import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { Card } from '@/components/ui/card'
import { loadMusicLibrary } from '@/lib/daily-edit/music'
import { DAILY_EDIT_MUSIC_URL, DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'

export default async function MusicLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>
}) {
  await requireAnyRole([...DAILY_EDIT_ROLES])
  const date = z.iso.date().safeParse((await searchParams).date)
  const back = `/admin/operations/invoices/capture${date.success ? `?date=${date.data}` : ''}#daily-edit-title`
  const tracks = (await loadMusicLibrary().catch(() => [])).filter(
    ({ previewPath }) => previewPath,
  )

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
          Listen to a short sample of each track in the draft rotation.
        </p>
      </header>
      {tracks.length ? (
        <ol className="grid gap-3 sm:grid-cols-2">
          {tracks.map(({ id, title, artist, description }) => (
            <li key={id}>
              <Card className="gap-3 p-4">
                <div>
                  <h2 className="font-semibold">{title ?? id}</h2>
                  <p className="text-muted-foreground text-sm">
                    {[artist, description].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <audio
                  controls
                  controlsList="nodownload"
                  preload="none"
                  className="w-full"
                  src={`${DAILY_EDIT_MUSIC_URL}/${id}`}
                  aria-label={`Preview ${title ?? id}`}
                />
              </Card>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground text-sm">
          Music previews are unavailable.
        </p>
      )}
    </main>
  )
}
