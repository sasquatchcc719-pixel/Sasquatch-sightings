import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import type { createAdminClient } from '@/supabase/server'
import { finishedVideoKey } from '@/lib/publishing/shared'
import { readFinishedVideoFrame } from './finished-video-frame'
import { generateNanoBananaCover } from './nano-banana'
import {
  DAILY_EDIT_BUCKET,
  youtubeCoverBrief,
  youtubeCoverFormat,
} from './shared'
import {
  cropYouTubeFrame,
  finishNanoBananaCover,
  makeYouTubeCover,
} from './youtube-thumbnails'

const maxImageBytes = 10_000_000
const imageUpload = z.uuid()
const engine = z.enum(['auto', 'nano-banana', 'template'])

export const standaloneThumbnailInput = z
  .strictObject({
    file: z
      .strictObject({
        download_url: z.url().max(8192),
        file_id: z.string().min(1).max(300),
        mime_type: z.string().optional(),
        file_name: z.string().optional(),
      })
      .optional(),
    imageUpload: imageUpload.optional(),
    finishedVideo: finishedVideoKey.optional(),
    at: z.number().nonnegative().max(3600).optional(),
    headline: z.string().trim().min(1).max(55),
    brief: youtubeCoverBrief.optional(),
    format: youtubeCoverFormat,
    engine: engine.optional(),
  })
  .refine(
    ({ file, imageUpload, finishedVideo, at }) =>
      Number(!!file) + Number(!!imageUpload) + Number(!!finishedVideo) === 1 &&
      (at === undefined || !!finishedVideo),
    'Choose exactly one image attachment, private upload, or finished video. Timestamps apply to videos.',
  )

export const standaloneThumbnailOutput = z.object({
  format: youtubeCoverFormat,
  source: z.enum(['nano-banana', 'sightings-template']),
  downloadUrl: z.url(),
  expiresIn: z.number(),
  frameAt: z.number().optional(),
  note: z.string().optional(),
})

type Db = ReturnType<typeof createAdminClient>

function privateFolder(subject: string) {
  return `thumbnail-workspace/${createHash('sha256').update(subject).digest('hex')}`
}

export async function createThumbnailReferenceUpload(db: Db, subject: string) {
  const key = randomUUID()
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .createSignedUploadUrl(`${privateFolder(subject)}/input/${key}.jpg`, {
      upsert: false,
    })
  if (error || !data)
    throw new Error('Sightings could not prepare a private image upload.')
  return { key, uploadUrl: data.signedUrl, contentType: 'image/jpeg' as const }
}

async function readChatImage(address: string) {
  const url = new URL(address)
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'files.oaiusercontent.com' ||
    url.port ||
    url.username ||
    url.password
  )
    throw new Error(
      'Use the actual ChatGPT image attachment or a private Sightings upload.',
    )
  const response = await fetch(url, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null)
  if (!response?.ok || !response.body)
    throw new Error(
      'That ChatGPT image attachment is unavailable or has expired.',
    )
  if (Number(response.headers.get('content-length')) > maxImageBytes) {
    await response.body.cancel()
    throw new Error('Use an image smaller than 10 MB.')
  }
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxImageBytes) {
        await reader.cancel()
        throw new Error('Use an image smaller than 10 MB.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, size)
}

async function readUploadedImage(db: Db, subject: string, key: string) {
  const bucket = db.storage.from(DAILY_EDIT_BUCKET)
  const path = `${privateFolder(subject)}/input/${key}.jpg`
  const { data: info, error: infoError } = await bucket.info(path)
  if (
    infoError ||
    !info ||
    (info.contentType ?? info.metadata?.mimetype) !== 'image/jpeg'
  )
    throw new Error(
      'Upload the JPEG to the private link before making the thumbnail.',
    )
  if (Number(info.size ?? info.metadata?.size) > maxImageBytes)
    throw new Error('Use an image smaller than 10 MB.')
  const { data, error } = await bucket.download(path)
  if (error || !data)
    throw new Error('Sightings could not open that private image.')
  if (data.size > maxImageBytes)
    throw new Error('Use an image smaller than 10 MB.')
  return Buffer.from(await data.arrayBuffer())
}

async function normalizeStill(frame: Buffer) {
  if (!frame.length || frame.length > maxImageBytes)
    throw new Error('Use an image smaller than 10 MB.')
  // Reject XML, animation, and unsupported formats before invoking a decoder.
  const jpeg = frame.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
  const png = frame
    .subarray(0, 8)
    .equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  const webp =
    frame.toString('ascii', 0, 4) === 'RIFF' &&
    frame.toString('ascii', 8, 12) === 'WEBP'
  if (!jpeg && !png && !webp)
    throw new Error('Choose a JPEG, PNG, or WebP still image.')
  const image = sharp(frame, { limitInputPixels: 25_000_000 })
  const meta = await image.metadata().catch(() => null)
  if (!meta || (meta.pages ?? 1) > 1)
    throw new Error('Choose a readable still image.')
  return image
    .rotate()
    .flatten({ background: '#141716' })
    .resize({
      width: 1600,
      height: 1600,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 90 })
    .toBuffer()
    .catch(() => {
      throw new Error('Choose a readable still image.')
    })
}

export async function makeStandaloneThumbnail(
  db: Db,
  subject: string,
  input: z.infer<typeof standaloneThumbnailInput>,
) {
  const key = process.env.SIGHTINGS_NANO_BANANA_API_KEY
  if (input.engine === 'nano-banana' && !key)
    throw new Error(
      'Nano Banana is unavailable until the Sightings API key is configured. You can use the branded template now.',
    )
  const { headline, brief, format } = input
  const video = input.finishedVideo
    ? await readFinishedVideoFrame(db, input.finishedVideo, input.at)
    : undefined
  const frame = await normalizeStill(
    video?.frame ??
      (input.file
        ? await readChatImage(input.file.download_url)
        : await readUploadedImage(
            db,
            subject,
            imageUpload.parse(input.imageUpload),
          )),
  )
  const logo = join(process.cwd(), 'public/sasquatch-website-logo.png')
  let jpeg: Buffer | undefined
  let note: string | undefined
  if (key && input.engine !== 'template') {
    try {
      const cropped = await cropYouTubeFrame(frame, format)
      const reference = await cropped
        .resize({ width: 1024, height: 1024, fit: 'inside' })
        .jpeg()
        .toBuffer()
      const cover = await generateNanoBananaCover({
        key,
        frame: reference,
        headline,
        brief,
        format,
        referenceKind: 'editor',
      })
      jpeg = await finishNanoBananaCover(cover, logo, format)
    } catch {
      if (input.engine === 'nano-banana')
        throw new Error('Nano Banana could not finish this thumbnail.')
      note =
        'Nano Banana could not finish this thumbnail. This preview uses the branded template.'
    }
  } else if (!key && input.engine !== 'template') {
    note =
      'Nano Banana is not configured. This preview uses the branded template.'
  }
  const source = jpeg ? 'nano-banana' : 'sightings-template'
  jpeg ??= await makeYouTubeCover(frame, headline, logo, format)
  const hash = createHash('sha256').update(jpeg).digest('hex')
  const bucket = db.storage.from(DAILY_EDIT_BUCKET)
  const path = `${privateFolder(subject)}/output/${hash}.jpg`
  const { error: writeError } = await bucket.upload(path, jpeg, {
    contentType: 'image/jpeg',
    cacheControl: '0',
    upsert: false,
  })
  if (writeError && (await bucket.info(path)).error)
    throw new Error('Sightings could not save the private thumbnail.')
  const expiresIn = 300
  const { data, error } = await bucket.createSignedUrl(path, expiresIn, {
    download: `sasquatch-youtube-${format}.jpg`,
  })
  if (error || !data)
    throw new Error('Sightings could not open the private thumbnail.')
  return {
    jpeg,
    view: standaloneThumbnailOutput.parse({
      source,
      format,
      downloadUrl: data.signedUrl,
      expiresIn,
      frameAt: video?.at,
      note,
    }),
  }
}
