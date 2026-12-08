import { Sandbox } from '@vercel/sandbox'
import type { createAdminClient } from '@/supabase/server'
import { finishedVideoSource } from '@/lib/publishing/finished-video'
import { finishedVideoMaxBytes } from '@/lib/publishing/shared'
import { DAILY_EDIT_BUCKET } from './shared'

const framePath = '/tmp/thumbnail-frame.jpg'

// Only the signed GET for one verified video is passed through to the sandbox.
const extractFrame = String.raw`
const { execFileSync } = require('node:child_process')
const { createWriteStream } = require('node:fs')
const { Readable } = require('node:stream')
const { pipeline } = require('node:stream/promises')
const [url, seconds] = process.argv.slice(1)
const video = '/tmp/thumbnail-source.mp4'
const safeInput = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2']
async function main() {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > ${finishedVideoMaxBytes})
    throw new Error('Video unavailable')
  let size = 0
  await pipeline(Readable.fromWeb(response.body), async function* (chunks) {
    for await (const chunk of chunks) {
      size += chunk.length
      if (size > ${finishedVideoMaxBytes}) throw new Error('Video too large')
      yield chunk
    }
  }, createWriteStream(video))
  const duration = Number(execFileSync('/usr/bin/ffprobe', [
    '-v','error', ...safeInput, '-show_entries','format=duration','-of','csv=p=0',video,
  ], {timeout:8000}).toString().trim())
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid duration')
  const at = seconds ? Number(seconds) : Math.min(5, duration * .35)
  if (at < 0 || at >= duration) {
    console.log('timestamp-out-of-range')
    process.exitCode = 2
    return
  }
  execFileSync('/usr/bin/ffmpeg', ['-nostdin','-v','error','-ss',String(at),
    ...safeInput,'-i',video,'-map','0:V:0','-frames:v','1',
    '-vf','scale=1600:1600:force_original_aspect_ratio=decrease,setsar=1',
    '-q:v','2','${framePath}'], {timeout:15000})
  console.log(at)
}
main().catch(() => { process.exitCode = 1 })
`

export async function readFinishedVideoFrame(
  db: ReturnType<typeof createAdminClient>,
  key: string,
  at?: number,
) {
  const source = await finishedVideoSource(db, key, key.slice(0, 10))
  if (!source) throw new Error('Choose a saved finished MP4 from Sightings.')
  const image = process.env.SIGHTINGS_EDIT_RENDER_IMAGE
  const storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!image || !/@sha256:[a-f0-9]{64}$/.test(image) || !storageUrl)
    throw new Error('The cloud frame extractor is unavailable.')
  const storage = new URL(storageUrl)
  const { data, error } = await db.storage
    .from(DAILY_EDIT_BUCKET)
    .createSignedUrl(source.artifact, 90)
  if (error || !data || new URL(data.signedUrl).origin !== storage.origin)
    throw new Error('Sightings could not open that private MP4.')
  const sandbox = await Sandbox.create({
    image,
    persistent: false,
    resources: { vcpus: 1 },
    timeout: 60_000,
    networkPolicy: { allow: [storage.hostname] },
  })
  try {
    const result = await sandbox.runCommand({
      cmd: '/usr/local/bin/node',
      args: [
        '-e',
        extractFrame,
        data.signedUrl,
        at === undefined ? '' : String(at),
      ],
    })
    if (result.exitCode === 2)
      throw new Error('Choose a timestamp inside the finished video.')
    if (result.exitCode !== 0)
      throw new Error(
        'Sightings could not extract a frame from that finished MP4.',
      )
    const frame = await sandbox.readFileToBuffer({ path: framePath })
    if (!frame?.length)
      throw new Error(
        'Sightings could not extract a frame from that finished MP4.',
      )
    return { frame, at: Number((await result.stdout()).trim()) }
  } finally {
    await sandbox.stop()
  }
}
