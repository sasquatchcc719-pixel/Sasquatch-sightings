import { NextRequest, NextResponse } from 'next/server'
import {
  editSelection,
  type EditSelection,
} from '@/lib/daily-edit/studio-shared'
import { requireAnyRole } from '@/lib/auth'
import { queueDailyEdit } from '@/lib/daily-edit/queue'
import { queueReframe, undoDailyEdit } from '@/lib/daily-edit/reframe'
import { listCutaways } from '@/lib/daily-edit/cutaways'
import { loadMusicLibrary, musicIsInSeason } from '@/lib/daily-edit/music'
import { loadMusicPreviews } from '@/lib/daily-edit/music-previews'
import { dailyEditLibraryBucket } from '@/lib/daily-edit/library-storage'
import { createAdminClient } from '@/supabase/server'
import {
  DAILY_EDIT_BUCKET,
  DAILY_EDIT_ROLES,
  dailyEditCommand,
  voiceoverTakePath,
  youtubeCoverFormat,
  youtubeCoverPath,
} from '@/lib/daily-edit/shared'
import {
  dailyEditView,
  getSelectedEdit,
  editSourcesStillCleared,
  editStorageKey,
  updateDailyEdit,
  type EditRow,
} from '@/lib/daily-edit/store'

const headers = { 'Cache-Control': 'private, no-store' }
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers })
const failure = (error: string, status: number) => json({ error }, status)
const seasonalFailure = () =>
  failure(
    'This soundtrack is out of season. Request a new cut to post it.',
    409,
  )

async function hasSeasonalClearance(row: EditRow) {
  if (row.remove_music || !row.plan?.track) return true
  const track = (await loadMusicLibrary()).find(
    ({ id }) => id === row.plan?.track,
  )
  return !track || musicIsInSeason(track)
}

async function withDay(
  request: NextRequest,
  run: (
    db: ReturnType<typeof createAdminClient>,
    selection: EditSelection,
    access: Awaited<ReturnType<typeof requireAnyRole>>,
  ) => Promise<NextResponse>,
) {
  try {
    const access = await requireAnyRole([...DAILY_EDIT_ROLES])
    const { searchParams } = request.nextUrl
    const selection = editSelection.safeParse({
      date: searchParams.get('date') ?? undefined,
      project: searchParams.get('project') ?? undefined,
    })
    if (!selection.success)
      return failure('Choose a valid date or project.', 400)
    return await run(createAdminClient(), selection.data, access)
  } catch (error) {
    if (error instanceof Error && error.message === 'Not authorized') {
      return failure('Content access required.', 403)
    }
    console.error(
      '[daily-edit] request failed',
      error instanceof Error ? error.name : 'Storage or database error',
    )
    return failure('Could not open daily edits. Please try again.', 500)
  }
}

export async function GET(request: NextRequest) {
  return withDay(request, async (db, selection) => {
    if (request.nextUrl.searchParams.has('music-library'))
      return json({ tracks: await loadMusicPreviews() })
    if (request.nextUrl.searchParams.has('library')) {
      const [tracks, cutaways] = await Promise.all([
        loadMusicLibrary().catch(() => []),
        listCutaways().catch(() => []),
      ])
      return json({
        music: tracks
          .filter((track) => track.active && musicIsInSeason(track))
          .map(({ id, title }) => ({ id, title: title || id })),
        cutaways: cutaways.map(({ id, title, durationSeconds }) => ({
          id,
          title,
          durationSeconds,
        })),
      })
    }
    const row = await getSelectedEdit(db, selection)
    const media = request.nextUrl.searchParams.get('media')
    if (media === null) return json({ draft: await dailyEditView(db, row) })
    const download = request.nextUrl.searchParams.has('download')
    const rawCover = request.nextUrl.searchParams.get('thumbnail')
    const cover = youtubeCoverFormat.safeParse(rawCover)
    if (rawCover !== null && !cover.success)
      return failure('Choose a YouTube thumbnail format.', 400)
    if (
      !row?.artifact ||
      row.revision !== media ||
      (download
        ? row.status !== 'approved'
        : !['review', 'approved'].includes(row.status)) ||
      !(await editSourcesStillCleared(db, row))
    ) {
      return failure('This media is unavailable for review or download.', 404)
    }
    if (download && !cover.success && !(await hasSeasonalClearance(row)))
      return seasonalFailure()
    if (!download && request.nextUrl.searchParams.has('voiceover')) {
      const take = row.plan?.voiceover?.take
      if (!take)
        return failure('This voiceover is unavailable for review.', 404)
      const { data, error } = await db.storage
        .from(dailyEditLibraryBucket)
        .createSignedUrl(voiceoverTakePath(editStorageKey(row), take), 60)
      if (error) throw error
      return NextResponse.redirect(data.signedUrl, { headers })
    }
    if (
      cover.success &&
      (row.plan?.decision !== 'video' || !row.plan.hasYouTubeCovers)
    )
      return failure(
        'YouTube thumbnails are unavailable for this version.',
        404,
      )
    const extension = row.plan?.decision === 'photo' ? 'jpg' : 'mp4'
    const poster =
      !download &&
      extension === 'mp4' &&
      request.nextUrl.searchParams.has('poster')
    const strip =
      !download &&
      extension === 'mp4' &&
      request.nextUrl.searchParams.has('strip')
    if (strip && !row.plan?.hasThumbnails)
      return failure('Shot thumbnails are unavailable for this version.', 404)
    const artifact = cover.success
      ? youtubeCoverPath(row.artifact, cover.data)
      : poster
        ? `${row.artifact}.poster.jpg`
        : strip
          ? `${row.artifact}.shots.jpg`
          : row.artifact
    const date = selection.date ?? selection.project
    const filename = cover.success
      ? `sasquatch-${date}-youtube-${cover.data}.jpg`
      : `sasquatch-${date}.${extension}`
    const { data, error } = await db.storage
      .from(DAILY_EDIT_BUCKET)
      .createSignedUrl(
        artifact,
        60,
        download ? { download: filename } : undefined,
      )
    if (error) throw error
    return NextResponse.redirect(data.signedUrl, { headers })
  })
}

export async function POST(request: NextRequest) {
  return withDay(request, async (db, selection, access) => {
    const result = dailyEditCommand.safeParse(
      await request.json().catch(() => null),
    )
    if (!result.success)
      return failure(
        result.error.issues[0]?.message ?? 'Check the draft details.',
        400,
      )
    const command = result.data
    const row = await getSelectedEdit(db, selection)
    const conflict = () =>
      failure('This draft changed. Refresh and try again.', 409)
    if (command.revision !== (row?.revision ?? null)) return conflict()

    if (command.action === 'rerender') {
      const queued = await queueReframe(db, row, command, access.id)
      return queued.status !== 202
        ? failure(queued.error, queued.status)
        : json(
            { queued: true, revision: queued.revision, change: queued.change },
            202,
          )
    }

    if (command.action === 'undo') {
      const result = await undoDailyEdit(db, row, command.revision, access.id)
      return result.status !== 200
        ? failure(result.error, result.status)
        : json({ revision: result.revision, change: result.change })
    }

    if (command.action === 'generate' || command.action === 'assemble') {
      const queued = await queueDailyEdit(
        db,
        selection.date ?? null,
        access.id,
        row,
        command.action === 'generate' ? command.note || null : null,
        command.action === 'assemble' ? command.shots : undefined,
      )
      if (!queued.revision)
        return failure(
          queued.error ?? 'This draft changed. Refresh and try again.',
          409,
        )
      return json({ queued: true }, 202)
    }

    if (!row || !(await editSourcesStillCleared(db, row))) return conflict()

    if (command.action === 'hold') {
      if (row.status !== 'review') return conflict()
      const updated = await updateDailyEdit(db, row, {
        status: 'held',
        message:
          'Held for customer privacy. Request a new cut if the identifying details can be removed.',
      })
      return updated ? json({ saved: true }) : conflict()
    }

    if (command.action === 'approve') {
      if (access.role !== 'owner' && access.role !== 'admin')
        return failure('Owner approval is required.', 403)
      if (row.status !== 'review' || !row.artifact) return conflict()
      if (!(await hasSeasonalClearance(row))) return seasonalFailure()
      const updated = await updateDailyEdit(db, row, {
        status: 'approved',
        approved_by: access.id,
        approved_at: new Date().toISOString(),
      })
      return updated ? json({ saved: true }) : conflict()
    }

    if (row.status !== 'approved') return conflict()
    const { channel, url, inquiries, booked, referrals } = command
    const updated = await updateDailyEdit(db, row, {
      posts: { ...row.posts, [channel]: { url, inquiries, booked, referrals } },
    })
    return updated ? json({ saved: true }) : conflict()
  })
}
