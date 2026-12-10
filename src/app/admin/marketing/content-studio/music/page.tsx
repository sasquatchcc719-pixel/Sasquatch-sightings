import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { editSelection, studioUrl } from '@/lib/daily-edit/studio-shared'
import { requireAnyRole } from '@/lib/auth'
import { Card } from '@/components/ui/card'
import { loadMusicLibrary } from '@/lib/daily-edit/music'
import { DAILY_EDIT_MUSIC_URL, DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'

const monthName = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  timeZone: 'UTC',
})

export default async function MusicLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; project?: string }>
}) {
  await requireAnyRole([...DAILY_EDIT_ROLES])
  const selection = editSelection.safeParse(await searchParams)
  const back = studioUrl(selection.success ? selection.data : undefined)
  const tracks = (await loadMusicLibrary().catch(() => [])).filter(
    ({ active }) => active,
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
          Play any track and scrub to the section you want to hear.
        </p>
      </header>
      {tracks.length ? (
        <ol className="grid gap-3 sm:grid-cols-2">
          {tracks.map(
            ({ id, title, artist, description, durationSeconds, months }) => (
              <li key={id}>
                <Card className="gap-3 p-4">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-semibold">{title ?? id}</h2>
                      {durationSeconds && (
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {Math.floor(durationSeconds / 60)}:
                          {String(Math.floor(durationSeconds % 60)).padStart(
                            2,
                            '0',
                          )}
                        </span>
                      )}
                    </div>
                    <p className="text-muted-foreground text-sm">
                      {[artist, description].filter(Boolean).join(' · ')}
                    </p>
                    {months && (
                      <p className="text-muted-foreground text-xs">
                        {months
                          .map((month) =>
                            monthName.format(
                              new Date(Date.UTC(2020, month - 1, 1)),
                            ),
                          )
                          .join(', ')}{' '}
                        only
                      </p>
                    )}
                  </div>
                  <audio
                    controls
                    controlsList="nodownload"
                    preload="none"
                    className="w-full"
                    src={`${DAILY_EDIT_MUSIC_URL}/${id}?trim=1`}
                    aria-label={`Play ${title ?? id}`}
                  />
                </Card>
              </li>
            ),
          )}
        </ol>
      ) : (
        <p className="text-muted-foreground text-sm">
          The music library is unavailable.
        </p>
      )}
    </main>
  )
}
