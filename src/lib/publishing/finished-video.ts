import { createHash, randomUUID } from 'node:crypto'
import type { createAdminClient } from '@/supabase/server'
import { DAILY_EDIT_BUCKET } from '@/lib/daily-edit/shared'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import {
  finishedVideoKey,
  finishedVideoMaxBytes,
  finishedVideoMaxMb,
  type FinishedVideo,
} from './shared'

const folder = 'publishing-uploads'
export const finishedVideoPrefix = `${folder}/`

type Db = ReturnType<typeof createAdminClient>

function describe(key: string): FinishedVideo | null {
  if (!finishedVideoKey.safeParse(key).success) return null
  const [date, , ...title] = key.slice(0, -4).split('_')
  return { key, date, title: title.join(' ') }
}

function videoKey(title: string, revision: string) {
  const label = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 -]/g, ' ')
    .replace(/ +/g, ' ')
    .slice(0, 100)
    .trim()
  return `${mountainDateKey(new Date())}_${revision}_${label || 'Finished video'}.mp4`
}

export async function createFinishedVideoUpload(
  db: Db,
  title: string,
  sha256?: string,
) {
  const key = videoKey(title, sha256 ? digestRevision(sha256) : randomUUID())
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .createSignedUploadUrl(`${finishedVideoPrefix}${key}`, { upsert: false })
  if (error) throw error
  // Browser uploads can include punctuation or Unicode that the key omits.
  // A title is only visible after the corresponding MP4 exists in Storage.
  if (describe(key)?.title !== title)
    await saveFinishedVideoTitle(db, key, title)
  return { key, path: data.path, token: data.token, signedUrl: data.signedUrl }
}

export async function verifyFinishedVideoUpload(
  db: Db,
  key: string,
  sha256: string,
) {
  const video = describe(key)
  if (!video || key.split('_')[1] !== digestRevision(sha256))
    throw new Error('The upload key does not match this file checksum.')
  const source = await finishedVideoSource(db, key, video.date)
  if (!source) throw new Error('The private upload has not finished.')
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .download(source.artifact)
    .asStream()
  if (error || !data)
    throw new Error('Sightings could not verify the saved video.')
  const hash = createHash('sha256')
  const header = Buffer.alloc(12)
  let offset = 0
  const reader = data.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset < header.length)
        header.set(value.subarray(0, header.length - offset), offset)
      offset += value.byteLength
      if (offset > finishedVideoMaxBytes) {
        await reader.cancel()
        throw new Error('The saved file exceeds the private upload limit.')
      }
      hash.update(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (offset < header.length || !isMp4(header) || hash.digest('hex') !== sha256)
    throw new Error('The saved file differs from the intended MP4.')
  const [named] = await withFinishedVideoTitles(db, [video])
  return named
}

export async function importChatFinishedVideo(
  db: Db,
  url: string,
  title: string,
) {
  const bytes = await readChatVideo(url)
  const key = videoKey(
    title,
    digestRevision(createHash('sha256').update(bytes).digest('hex')),
  )
  const video = describe(key)!
  const { error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .upload(`${finishedVideoPrefix}${key}`, bytes, {
      contentType: 'video/mp4',
      cacheControl: '0',
      upsert: false,
    })
  if (error && !(await finishedVideoSource(db, key, video.date))) {
    throw new Error('Sightings could not store the finished video.')
  }
  return video
}

function digestRevision(sha256: string) {
  // Use the content digest as a UUIDv8 so a retry can't replace the original.
  const digest = Buffer.from(sha256.slice(0, 32), 'hex')
  digest[6] = (digest[6] & 0x0f) | 0x80
  digest[8] = (digest[8] & 0x3f) | 0x80
  const id = digest.toString('hex')
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`
}

function isMp4(bytes: Buffer) {
  return bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp'
}

async function readChatVideo(address: string) {
  const url = new URL(address)
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'files.oaiusercontent.com' ||
    url.port ||
    url.username ||
    url.password
  )
    throw new Error(
      'Use the file attachment from ChatGPT, with its temporary download link.',
    )

  let response: Response
  try {
    response = await fetch(url, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new Error(
      'ChatGPT’s temporary video link could not be opened. Try the file attachment again.',
    )
  }
  if (!response.ok || !response.body)
    throw new Error(
      'ChatGPT’s temporary video link is unavailable or has expired.',
    )

  if (Number(response.headers.get('content-length')) > finishedVideoMaxBytes) {
    await response.body.cancel()
    throw new Error(
      `Finished videos must be ${finishedVideoMaxMb} MB or smaller.`,
    )
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > finishedVideoMaxBytes) {
        await reader.cancel()
        throw new Error(
          `Finished videos must be ${finishedVideoMaxMb} MB or smaller.`,
        )
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = Buffer.concat(chunks, size)
  if (!isMp4(bytes)) throw new Error('Choose the finished MP4 from the chat.')
  return bytes
}

export async function listFinishedVideos(db: Db) {
  return (await listFinishedVideoPage(db, 0, 80)).videos
}

export async function listFinishedVideoPage(
  db: Db,
  offset: number,
  limit: number,
) {
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .list(folder, {
      limit: limit + 1,
      offset,
      sortBy: { column: 'created_at', order: 'desc' },
    })
  if (error) throw error
  const videos = data.slice(0, limit).flatMap((file) => {
    const video =
      file.id && file.metadata?.mimetype === 'video/mp4'
        ? describe(file.name)
        : null
    return video ? [video] : []
  })
  return {
    videos: await withFinishedVideoTitles(db, videos),
    hasMore: data.length > limit,
  }
}

async function withFinishedVideoTitles(db: Db, videos: FinishedVideo[]) {
  const keys = videos.map(({ key }) => key)
  // Keep the PostgREST query URL short even with long storage filenames.
  const batchSize = 20
  const batches = Array.from(
    { length: Math.ceil(keys.length / batchSize) },
    (_, index) => keys.slice(index * batchSize, (index + 1) * batchSize),
  )
  const rows = await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await db
        .from('finished_video_titles')
        .select('video_key, title')
        .in('video_key', batch)
      if (error) throw error
      return data
    }),
  )
  const titles = new Map(
    rows.flat().map(({ video_key, title }) => [video_key, title]),
  )
  return videos.map((video) => ({
    ...video,
    title: titles.get(video.key) ?? video.title,
  }))
}

async function saveFinishedVideoTitle(db: Db, key: string, title: string) {
  const { error } = await db
    .from('finished_video_titles')
    .upsert({ video_key: key, title })
  if (error) throw error
}

export async function renameFinishedVideo(db: Db, key: string, title: string) {
  const video = describe(key)
  if (!video || !(await finishedVideoSource(db, key, video.date))) return null
  await saveFinishedVideoTitle(db, key, title)
  return { ...video, title }
}

export async function findFinishedVideo(db: Db, key: string) {
  const video = describe(key)
  if (!video) return null
  const source = await finishedVideoSource(db, key, video.date)
  if (!source) return null
  const [named] = await withFinishedVideoTitles(db, [video])
  return { ...named, artifact: source.artifact }
}

export async function finishedVideoSource(db: Db, key: string, date: string) {
  if (describe(key)?.date !== date) return null
  const artifact = `${finishedVideoPrefix}${key}`
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .info(artifact)
  if (error) {
    if (error.status === 404 || error.statusCode === '404') return null
    throw error
  }
  const size = Number(data.size ?? data.metadata?.size)
  if (
    (data.contentType ?? data.metadata?.mimetype) !== 'video/mp4' ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > finishedVideoMaxBytes
  )
    return null
  return { artifact, revision: key.split('_')[1], kind: 'video' as const }
}
