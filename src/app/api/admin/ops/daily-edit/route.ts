import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAnyRole } from '@/lib/auth'
import { queueReframe } from '@/lib/daily-edit/reframe'
import { loadMusicLibrary, musicIsInSeason } from '@/lib/daily-edit/music'
import { createAdminClient } from '@/supabase/server'
import {
  DAILY_EDIT_BUCKET,
  DAILY_EDIT_ROLES,
  dailyEditCommand,
} from '@/lib/daily-edit/shared'
import {
  DAILY_EDITS_TABLE,
  dailyEditView,
  getDailyEdit,
  isWorking,
  sourcesStillCleared,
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
    date: string,
    access: Awaited<ReturnType<typeof requireAnyRole>>,
  ) => Promise<NextResponse>,
) {
  try {
    const access = await requireAnyRole([...DAILY_EDIT_ROLES])
    const date = z.iso
      .date()
      .safeParse(request.nextUrl.searchParams.get('date'))
    if (!date.success) return failure('Choose a valid service date.', 400)
    return await run(createAdminClient(), date.data, access)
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
  return withDay(request, async (db, date) => {
    const row = await getDailyEdit(db, date)
    const media = request.nextUrl.searchParams.get('media')
    if (media === null) return json({ draft: await dailyEditView(db, row) })
    const download = request.nextUrl.searchParams.has('download')
    if (
      !row?.artifact ||
      row.revision !== media ||
      (download
        ? row.status !== 'approved'
        : !['review', 'approved'].includes(row.status)) ||
      !(await sourcesStillCleared(db, date, row.sources))
    ) {
      return failure('This media is unavailable for review or download.', 404)
    }
    if (download && !(await hasSeasonalClearance(row))) return seasonalFailure()
    const extension = row.plan?.decision === 'photo' ? 'jpg' : 'mp4'
    const poster =
      !download &&
      extension === 'mp4' &&
      request.nextUrl.searchParams.has('poster')
    const artifact = poster ? `${row.artifact}.poster.jpg` : row.artifact
    const { data, error } = await db.storage
      .from(DAILY_EDIT_BUCKET)
      .createSignedUrl(
        artifact,
        60,
        download ? { download: `sasquatch-${date}.${extension}` } : undefined,
      )
    if (error) throw error
    return NextResponse.redirect(data.signedUrl, { headers })
  })
}

export async function POST(request: NextRequest) {
  return withDay(request, async (db, date, access) => {
    const result = dailyEditCommand.safeParse(
      await request.json().catch(() => null),
    )
    if (!result.success)
      return failure(
        result.error.issues[0]?.message ?? 'Check the draft details.',
        400,
      )
    const command = result.data
    const row = await getDailyEdit(db, date)
    const conflict = () =>
      failure('This draft changed. Refresh and try again.', 409)
    if (command.revision !== (row?.revision ?? null)) return conflict()

    if (command.action === 'rerender') {
      const queued = await queueReframe(db, row, command, access.id)
      return queued.status !== 202
        ? failure(queued.error, queued.status)
        : json({ queued: true, revision: queued.revision }, 202)
    }

    if (command.action === 'generate') {
      if (row && (isWorking(row) || Object.keys(row.posts).length)) {
        return failure(
          'Wait for the current edit or choose a day without a recorded post.',
          409,
        )
      }
      const patch: Partial<EditRow> = {
        revision: randomUUID(),
        requested_by: access.id,
        requested_at: new Date().toISOString(),
        status: 'queued',
        claim_expires_at: null,
        artifact: null,
        revision_note: command.note || null,
        layout_override: null,
        remove_music: false,
        music_slot: null,
        plan: null,
        sources: [],
        message: null,
        approved_at: null,
        approved_by: null,
      }
      if (row) {
        if (!(await updateDailyEdit(db, row, patch))) return conflict()
      } else {
        const { error } = await db
          .from(DAILY_EDITS_TABLE)
          .insert({ ...patch, service_date: date })
        if (error?.code === '23505') return conflict()
        if (error) throw error
      }
      return json({ queued: true }, 202)
    }

    if (!row || !(await sourcesStillCleared(db, date, row.sources)))
      return conflict()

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
