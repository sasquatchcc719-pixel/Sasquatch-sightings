import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { studioProjectInputs } from './studio-inputs'
import { studioInputsBucket, studioMaximumFiles } from './studio-shared'
import { jobCaptureBucket } from '@/lib/ops/job-capture.server'
import { loadMusicLibrary, musicIsInSeason } from './music'
import { resolveCutaway } from './cutaways'
import { framingBounds } from './framing'
import { dailyEditLibraryBucket, stageLibraryAsset } from './library-storage'
import {
  generateNarration,
  NarrationError,
  voiceoverSampleRate,
} from './live-narration'
import {
  chooseMusicStart,
  makePlan,
  validatePlan,
  type PlanningAsset,
} from './planner'
import {
  framingPreview,
  encodeVoiceover,
  inspectAsset,
  renderEdit,
  renderYouTubeCovers,
  shotThumbnails,
  studioPhotoClip,
  videoPoster,
} from './render'
import {
  DAILY_EDIT_BUCKET,
  voiceoverTakePath,
  youtubeCoverPath,
  type YouTubeCoverFormat,
} from './shared'
import {
  DAILY_EDITS_TABLE,
  dailyEditInputs,
  editSourcesStillCleared,
  editStorageKey,
  updateDailyEdit,
  type EditDb,
  type EditRow,
  type EditSource,
} from './store'

export async function claimDailyEdit(db: EditDb) {
  const { data, error } = await db
    .from(DAILY_EDITS_TABLE)
    .select('*')
    .or(
      `status.eq.queued,and(status.eq.processing,claim_expires_at.lt.${new Date().toISOString()})`,
    )
    .order('requested_at')
    .limit(1)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  return updateDailyEdit(db, data as EditRow, {
    status: 'processing',
    claim_expires_at: new Date(Date.now() + 25 * 60_000).toISOString(),
  })
}

async function downloadAsset(
  db: EditDb,
  cwd: string,
  source: EditSource,
  index: number,
  project: boolean,
) {
  const bucket = source.projectId
    ? db.storage.from(studioInputsBucket)
    : jobCaptureBucket(db)
  const { data, error } = await bucket.createSignedUrl(
    `${source.projectId ?? source.appointmentId}/${source.file}`,
    120,
  )
  if (error) throw error
  const path = join(cwd, `capture-${index}${extname(source.file)}`)
  const response = await fetch(data.signedUrl, {
    signal: AbortSignal.timeout(180_000),
  })
  if (!response.ok || !response.body)
    throw new Error('Could not download the capture')
  await pipeline(
    Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
    createWriteStream(path, { mode: 0o600 }),
  )
  if (project && source.kind === 'photo')
    return studioPhotoClip(cwd, path, index)
  return inspectAsset(path, source.kind)
}

export async function runDailyEdit(db: EditDb, row: EditRow) {
  const cwd = await mkdtemp(join(tmpdir(), 'sightings-daily-edit-'))
  const output = db.storage.from(DAILY_EDIT_BUCKET)
  const narrationStorage = db.storage.from(dailyEditLibraryBucket)
  const uploaded: string[] = []
  let uploadedNarration: string | undefined
  const finish = (patch: Partial<EditRow>) =>
    updateDailyEdit(db, row, { ...patch, claim_expires_at: null })
  try {
    const reuse = row.plan?.decision === 'video'
    const jobs: { note: string; sources: EditSource[] }[] =
      reuse || !row.service_date
        ? []
        : await dailyEditInputs(db, row.service_date)
    if (!reuse && !row.service_date && row.id) {
      const projectInputs = await studioProjectInputs(db, row)
      if (projectInputs[0].media.length <= studioMaximumFiles)
        jobs.push(
          ...projectInputs.map(({ note, media }) => ({
            note,
            sources: media.map(({ source }) => source),
          })),
        )
    }
    const inputs = reuse
      ? row.sources.map((source) => ({ source, note: '', job: 0 }))
      : jobs.flatMap(({ sources, note }, job) =>
          sources.map((source) => ({ source, note, job })),
        )
    if (!inputs.length) {
      await finish({
        status: 'skipped',
        message: row.service_date
          ? 'No footage or photos with customer permission for this service date.'
          : 'Add one to eight video clips or photos to this project.',
      })
      return
    }
    const sources = inputs.map(({ source }) => source)
    if (!(await editSourcesStillCleared(db, row, sources))) {
      await finish({
        status: 'held',
        message:
          'A source capture or customer permission changed. Review the day before trying again.',
      })
      return
    }

    const assets: PlanningAsset[] = []
    for (const [index, { source, note, job }] of inputs.entries()) {
      assets.push({
        ...(await downloadAsset(db, cwd, source, index, !row.service_date)),
        note,
        job,
        ...(!row.service_date && source.kind === 'photo' && { still: true }),
        cameraFile: source.file
          .slice(37)
          .match(
            /^(?:IMG|VID|PXL)[_-]\d{4,}(?:[_-]\d+)?\.(?:mov|mp4|webm)$/i,
          )?.[0],
      })
    }
    if (!(await editSourcesStillCleared(db, row, sources))) {
      await finish({
        status: 'held',
        message: 'Customer permission changed before editing.',
      })
      return
    }

    const plan =
      reuse && row.plan
        ? validatePlan(
            {
              ...row.plan,
              layout: row.layout_override ?? row.plan.layout,
            },
            assets,
          )
        : await makePlan(
            cwd,
            assets,
            row.revision_note,
            row.service_date === null,
          )

    if (plan.decision === 'skip' || plan.decision === 'hold') {
      await finish({
        status: plan.decision === 'skip' ? 'skipped' : 'held',
        message: plan.reason,
      })
      return
    }

    let musicPath: string | undefined
    if (plan.decision === 'video' && !row.remove_music) {
      const tracks = await loadMusicLibrary()
      const now = new Date()
      let track = tracks.find(
        (entry) => entry.id === plan.track && musicIsInSeason(entry, now),
      )
      if (!track) {
        const rotation = tracks.filter(
          (entry) => entry.active && musicIsInSeason(entry, now),
        )
        if (!rotation.length) {
          await finish({
            status: 'failed',
            message:
              'Configure the approved music library before making a video draft.',
          })
          return
        }
        const { data: slot, error } = await db.rpc(
          'allocate_daily_edit_music',
          {
            p_service_date: row.service_date,
            p_revision: row.revision,
            p_version: row.version,
          },
        )
        if (error) throw error
        if (slot === null) return
        track = rotation[(slot - 1) % rotation.length]
      }
      if (!reuse || track.id !== plan.track)
        plan.musicStart = await chooseMusicStart(plan, track)
      plan.track = track.id
      musicPath = await stageLibraryAsset(
        track.path,
        join(cwd, `soundtrack${extname(track.path)}`),
      )
    } else if (plan.decision !== 'video') {
      plan.track = null
    }
    const cutaway = plan.cutaway
      ? await resolveCutaway(plan.cutaway, framingBounds(plan.shots).duration)
      : undefined
    if (cutaway) plan.cutaway = cutaway.cutaway
    let voiceoverPath: string | undefined
    if (plan.decision === 'video' && plan.voiceover) {
      const voiceover = plan.voiceover
      const take = voiceover.take
      if (take) {
        const { data, error } = await narrationStorage.download(
          voiceoverTakePath(editStorageKey(row), take),
        )
        if (error || !data)
          throw new NarrationError('The saved voiceover could not be loaded.')
        voiceoverPath = join(cwd, 'narration.mp3')
        await writeFile(
          voiceoverPath,
          new Uint8Array(await data.arrayBuffer()),
          { mode: 0o600 },
        )
      } else {
        const pcm = await generateNarration(voiceover)
        const duration = pcm.length / (2 * voiceoverSampleRate)
        if (voiceover.at + duration > framingBounds(plan.shots).duration)
          throw new NarrationError(
            'The read was too long for this video. Shorten the script or start it earlier.',
          )
        voiceoverPath = await encodeVoiceover(cwd, pcm, voiceoverSampleRate)
        voiceover.take = { revision: row.revision, id: randomUUID(), duration }
        const path = voiceoverTakePath(editStorageKey(row), voiceover.take)
        const { error } = await narrationStorage.upload(
          path,
          await readFile(voiceoverPath),
          {
            contentType: 'audio/mpeg',
            cacheControl: '0',
            upsert: false,
          },
        )
        if (error)
          throw new NarrationError(
            'The voiceover could not be saved. Try again.',
          )
        uploadedNarration = path
      }
    }
    const logoPath = join(process.cwd(), 'public/sasquatch-website-logo.png')
    const rendered = await renderEdit(
      cwd,
      plan,
      assets,
      logoPath,
      musicPath,
      cutaway
        ? await inspectAsset(
            await stageLibraryAsset(cutaway.path, join(cwd, 'cutaway.mp4')),
            'video',
          )
        : undefined,
      voiceoverPath,
    )
    const used = [...new Set(plan.shots.map(({ asset }) => asset))]
    const selected = used.map((asset) => ({
      ...sources[asset]!,
      duration: assets[asset]!.duration,
    }))
    if (!(await editSourcesStillCleared(db, row, selected))) {
      await finish({
        status: 'held',
        message:
          'A source capture or customer permission changed during editing.',
      })
      return
    }

    const path = `${editStorageKey(row)}/${row.revision}/${randomUUID()}.${rendered.extension}`
    const { error } = await output.upload(path, await readFile(rendered.path), {
      contentType: rendered.mime,
      upsert: false,
    })
    if (error) throw error
    uploaded.push(path)
    let hasThumbnails = false
    let hasYouTubeCovers = false
    const nanoBananaCovers: YouTubeCoverFormat[] = []
    if (plan.decision === 'video') {
      const [preview, poster, thumbnails, covers] = await Promise.all([
        framingPreview(cwd, rendered.path, plan),
        videoPoster(cwd, rendered.path),
        shotThumbnails(cwd, plan).catch(() => null),
        plan.manual && !plan.hook.trim() && !plan.cover
          ? Promise.resolve(null)
          : renderYouTubeCovers(
              cwd,
              plan,
              assets,
              logoPath,
              process.env.SIGHTINGS_NANO_BANANA_API_KEY,
            ).catch(() => null),
      ])
      for (const [suffix, still] of [
        ['.jpg', preview],
        ['.poster.jpg', poster],
      ] as const) {
        const stillPath = `${path}${suffix}`
        const { error } = await output.upload(stillPath, still, {
          contentType: 'image/jpeg',
          upsert: false,
        })
        if (error) throw error
        uploaded.push(stillPath)
      }
      if (thumbnails) {
        const stripPath = `${path}.shots.jpg`
        const { error: stripError } = await output.upload(
          stripPath,
          thumbnails,
          {
            contentType: 'image/jpeg',
            upsert: false,
          },
        )
        if (!stripError) {
          uploaded.push(stripPath)
          hasThumbnails = true
        }
      }
      if (covers) {
        const saved = []
        for (const format of ['landscape', 'short'] as const) {
          const coverPath = youtubeCoverPath(path, format)
          const { error } = await output.upload(
            coverPath,
            covers[format].jpeg,
            {
              contentType: 'image/jpeg',
              upsert: false,
            },
          )
          if (!error) {
            saved.push(coverPath)
            if (covers[format].nanoBanana) nanoBananaCovers.push(format)
          }
        }
        hasYouTubeCovers = saved.length === 2
        if (hasYouTubeCovers) uploaded.push(...saved)
        else if (saved.length) await output.remove(saved)
      }
      if (!hasYouTubeCovers && (!plan.manual || plan.hook.trim() || plan.cover))
        console.warn(
          '[daily-edit] YouTube covers unavailable',
          row.service_date,
        )
    }

    if (
      hasYouTubeCovers &&
      !(await editSourcesStillCleared(db, row, selected))
    ) {
      await finish({
        status: 'held',
        message:
          'A source capture or customer permission changed during editing.',
      })
      return
    }
    const coverAsset = plan.cover ? used.indexOf(plan.cover.asset) : -1
    const persisted = await finish({
      status: 'review',
      artifact: path,
      sources: selected,
      message: null,
      plan: {
        ...plan,
        hasThumbnails,
        hasYouTubeCovers,
        nanoBananaCovers: hasYouTubeCovers ? nanoBananaCovers : [],
        cover:
          plan.cover && coverAsset >= 0
            ? { ...plan.cover, asset: coverAsset }
            : null,
        ...(reuse && row.plan?.change && { change: row.plan.change }),
        ...(reuse && row.plan?.undo && { undo: row.plan.undo }),
        shots: plan.shots.map((shot) => ({
          ...shot,
          asset: used.indexOf(shot.asset),
        })),
      },
    })
    if (persisted) {
      uploaded.length = 0
      uploadedNarration = undefined
    }
  } catch (error) {
    // SDK and media errors can include original paths or signed input URLs.
    console.error(
      '[daily-edit] worker failed',
      row.service_date,
      error instanceof Error ? error.name : 'UnknownError',
    )
    await finish({
      status: 'failed',
      message:
        error instanceof NarrationError
          ? error.message
          : 'Could not make the draft. Check the source files and worker configuration, then try again.',
    })
  } finally {
    if (uploaded.length) await output.remove(uploaded)
    if (uploadedNarration) await narrationStorage.remove([uploadedNarration])
    await rm(cwd, { recursive: true, force: true })
  }
}
