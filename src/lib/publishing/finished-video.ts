import { createHash, randomUUID } from 'node:crypto'
import type { createAdminClient } from '@/supabase/server'
import { DAILY_EDIT_BUCKET } from '@/lib/daily-edit/shared'
import { mountainDateKey } from '@/lib/ops/calendar-dates'
import {
  finishedVideoKey,
  finishedVideoMaxBytes,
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

export async function createFinishedVideoUpload(db: Db, title: string) {
  const key = videoKey(title, randomUUID())
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .createSignedUploadUrl(`${finishedVideoPrefix}${key}`, { upsert: false })
  if (error) throw error
  return { key, path: data.path, token: data.token }
}

export async function importChatFinishedVideo(
  db: Db,
  url: string,
  title: string,
) {
  const bytes = await readChatVideo(url)
  // Use the content digest as a UUIDv8 so a retry can't replace the original.
  const digest = createHash('sha256').update(bytes).digest()
  digest[6] = (digest[6] & 0x0f) | 0x80
  digest[8] = (digest[8] & 0x3f) | 0x80
  const id = digest.subarray(0, 16).toString('hex')
  const revision = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`
  const key = videoKey(title, revision)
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
    throw new Error('Finished videos must be 50 MB or smaller.')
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
        throw new Error('Finished videos must be 50 MB or smaller.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = Buffer.concat(chunks, size)
  if (bytes.length < 12 || bytes.toString('ascii', 4, 8) !== 'ftyp')
    throw new Error('Choose the finished MP4 from the chat.')
  return bytes
}

export async function listFinishedVideos(db: Db) {
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .list(folder, {
      limit: 80,
      sortBy: { column: 'created_at', order: 'desc' },
    })
  if (error) throw error
  return data.flatMap((file) => {
    const video =
      file.id && file.metadata?.mimetype === 'video/mp4'
        ? describe(file.name)
        : null
    return video ? [video] : []
  })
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
