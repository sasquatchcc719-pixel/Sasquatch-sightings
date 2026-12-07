import { randomUUID } from 'node:crypto'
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

export async function createFinishedVideoUpload(db: Db, title: string) {
  const label = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 -]/g, ' ')
    .replace(/ +/g, ' ')
    .slice(0, 100)
    .trim()
  const key = `${mountainDateKey(new Date())}_${randomUUID()}_${label || 'Finished video'}.mp4`
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .createSignedUploadUrl(`${finishedVideoPrefix}${key}`, { upsert: false })
  if (error) throw error
  return { key, path: data.path, token: data.token }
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
