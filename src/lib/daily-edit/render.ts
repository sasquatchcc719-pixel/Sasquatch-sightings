import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import type { EditPlan } from './shared'

const exec = promisify(execFile)
const width = 720
const height = 1280
const inputFormats =
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,jpeg_pipe,png_pipe,webp_pipe,avif,heif,image2'
const mediaProcessEnv = {
  PATH: process.env.PATH,
  LANG: process.env.LANG,
  NODE_ENV: process.env.NODE_ENV ?? 'production',
}
export type LocalAsset = {
  path: string
  kind: 'photo' | 'video'
  duration: number
  hasAudio: boolean
  portrait: boolean
  hdr: boolean
}

async function convert(args: string[], cwd: string) {
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], {
    cwd,
    timeout: 120_000,
    env: mediaProcessEnv,
  })
}

export async function inspectAsset(
  path: string,
  kind: LocalAsset['kind'],
): Promise<LocalAsset> {
  const { stdout } = await exec(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-format_whitelist',
      inputFormats,
      '-show_entries',
      'stream=codec_type,width,height,color_transfer:stream_side_data=rotation:format=duration',
      '-of',
      'json',
      path,
    ],
    { timeout: 12_000, env: mediaProcessEnv },
  )
  const info = JSON.parse(stdout)
  const video = info.streams.find(
    (stream: { codec_type: string }) => stream.codec_type === 'video',
  )
  const duration = kind === 'photo' ? 0 : Number(info.format.duration)
  if (
    !video?.width ||
    !video.height ||
    !Number.isFinite(duration) ||
    (kind === 'video' && duration < 0.5)
  ) {
    throw new Error('Unsupported capture')
  }
  const rotated = video.side_data_list?.some(
    (data: { rotation?: number }) => Math.abs(data.rotation ?? 0) % 180 === 90,
  )
  return {
    path,
    kind,
    duration,
    portrait: rotated ? video.width > video.height : video.height > video.width,
    hdr: ['arib-std-b67', 'smpte2084'].includes(video.color_transfer),
    hasAudio: info.streams.some(
      (stream: { codec_type: string }) => stream.codec_type === 'audio',
    ),
  }
}

export async function sampleAsset(
  asset: LocalAsset,
  cwd: string,
  index: number,
) {
  const fractions =
    asset.kind === 'photo'
      ? [0]
      : asset.duration > 25
        ? [0.08, 0.24, 0.46, 0.65, 0.83]
        : [0.14, 0.49, 0.85]
  const positions = fractions.map((part) => asset.duration * part)
  const frames = []
  for (const [frame, offset] of positions.entries()) {
    const file = join(cwd, `sample-${index}-${frame}.jpg`)
    await convert(
      [
        '-ss',
        offset.toFixed(2),
        ...captureInput(asset.path),
        '-vf',
        `${asset.hdr ? hdrToSdr : ''}scale=448:448:force_original_aspect_ratio=decrease`,
        '-frames:v',
        '1',
        '-q:v',
        '3',
        file,
      ],
      cwd,
    )
    frames.push({
      at: offset.toFixed(1),
      url: `data:image/jpeg;base64,${(await readFile(file)).toString('base64')}`,
    })
  }
  return frames
}

// Normalize phone HDR footage before applying SDR artwork and mixing clips.
const hdrToSdr =
  'scale=out_transfer=linear:out_primaries=bt709,format=gbrpf32le,tonemap=tonemap=mobius:desat=0,scale=out_transfer=bt709:out_color_matrix=bt709,'

function escapeText(value: string) {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }
  return value.replace(/[&<>"']/g, (character) => entities[character])
}

function textLines(value: string, limit: number) {
  const lines: string[] = []
  let line = ''
  for (const word of value.trim().split(/\s+/)) {
    if (line && line.length + word.length + 1 > limit) {
      lines.push(line)
      line = word
    } else line = line ? `${line} ${word}` : word
  }
  return [...lines, line].filter(Boolean)
}

async function overlay(
  cwd: string,
  logo: Buffer,
  plan: EditPlan,
  wideFrame: boolean,
  first: boolean,
  last: boolean,
) {
  const framed = plan.layout === 'framed' || plan.decision === 'photo'
  const title = first ? plan.hook : ''
  const lesson = last ? plan.takeaway : ''
  const labels = [
    {
      value: title,
      y: wideFrame ? 347 : framed ? 159 : 240,
      size: 48,
      max: 24,
      rows: 2,
    },
    {
      value: lesson,
      y: wideFrame ? 890 : framed ? 1122 : 1017,
      size: 35,
      max: 34,
      rows: 3,
    },
  ]
  const text = labels
    .map(({ value, y, size, max, rows }) => {
      let lines = textLines(value, max)
      while (lines.length > rows) lines = textLines(value, (max += 2))
      const singleLineSize = Math.min(
        size,
        Math.floor(1120 / Math.max(1, ...lines.map((line) => line.length))),
      )
      return lines
        .map((line, index) => {
          const at = y + index * (size + 4)
          return `<text x="46" y="${at}" font-family="Arial, DejaVu Sans, sans-serif" font-weight="bold" font-size="${singleLineSize}" fill="#fff">${escapeText(line)}</text>`
        })
        .join('')
    })
    .join('')
  const boxes = framed
    ? ''
    : `
    ${title ? '<rect x="30" y="181" width="660" height="166" rx="18" fill="#0a1511" fill-opacity=".86"/>' : ''}
    ${lesson ? '<rect x="30" y="967" width="660" height="186" rx="18" fill="#0a1511" fill-opacity=".86"/>' : ''}
  `
  const graphic =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="30" y="27" width="208" height="88" rx="14" fill="#f4f1e6"/>
    ${boxes}
    ${framed ? `<rect x="46" y="${wideFrame ? 421 : 222}" width="76" height="5" rx="2" fill="#85e2a1"/>` : ''}
    ${text}
    </svg>`)
  const path = join(cwd, 'edit-overlay.png')
  await sharp(graphic)
    .composite([{ input: logo, left: 46, top: 37 }])
    .png()
    .toFile(path)
  return path
}

const input = (path: string) => ['-protocol_whitelist', 'file,pipe', '-i', path]
const captureInput = (path: string) => [
  '-format_whitelist',
  inputFormats,
  ...input(path),
]
const encode = [
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-crf',
  '20',
  '-pix_fmt',
  'yuv420p',
  '-threads:v',
  '2',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-colorspace',
  'bt709',
]
const audio = ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2']

export async function renderEdit(
  cwd: string,
  plan: EditPlan,
  assets: LocalAsset[],
  logoPath: string,
  musicPath?: string,
) {
  const logo = await sharp(logoPath)
    .trim()
    .resize({ width: 175, height: 65, fit: 'inside' })
    .png()
    .toBuffer()
  const framed = plan.layout === 'framed' || plan.decision === 'photo'
  const wideFrame =
    framed && plan.shots.some((shot) => !assets[shot.asset].portrait)
  const layout = framed
    ? wideFrame
      ? 'scale=628:382:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=720:1280:(ow-iw)/2:452+(382-ih)/2:color=0x12231e'
      : 'scale=628:820:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=720:1280:(ow-iw)/2:246+(820-ih)/2:color=0x12231e'
    : 'scale=720:1280:force_original_aspect_ratio=increase:force_divisible_by=2:reset_sar=1,crop=720:1280'
  const clips = []
  for (const [index, shot] of plan.shots.entries()) {
    const asset = assets[shot.asset]
    const poster = await overlay(
      cwd,
      logo,
      plan,
      wideFrame,
      index === 0,
      index === plan.shots.length - 1,
    )
    const filters = `[0:v]${asset.hdr ? hdrToSdr : ''}${layout},format=yuv420p[frame];[frame][1:v]overlay=format=auto[v]`
    const inputs = [
      '-ss',
      String(shot.start),
      ...captureInput(asset.path),
      ...input(poster),
    ]
    const filtersAndMetadata = [
      '-filter_complex_threads',
      '1',
      '-filter_complex',
      filters,
      '-map',
      '[v]',
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
    ]
    if (plan.decision === 'photo') {
      const path = join(cwd, 'daily-edit.jpg')
      await convert(
        [...inputs, ...filtersAndMetadata, '-frames:v', '1', '-q:v', '3', path],
        cwd,
      )
      return { path, mime: 'image/jpeg', extension: 'jpg' }
    }
    const name = `shot-${index}.mp4`
    const hasAudio = asset.hasAudio && shot.keepAudio
    if (!hasAudio)
      inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo')
    const audioMapping = hasAudio
      ? ['-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0,apad']
      : ['-map', '2:a:0']
    await convert(
      [
        ...inputs,
        ...filtersAndMetadata,
        ...audioMapping,
        '-t',
        String(shot.end - shot.start),
        '-r',
        '30',
        ...encode,
        ...audio,
        name,
      ],
      cwd,
    )
    clips.push(`file '${name}'`)
  }
  await writeFile(join(cwd, 'shots.txt'), clips.join('\n'))
  const path = join(cwd, 'daily-edit.mp4')
  const mix = musicPath
    ? [
        '-stream_loop',
        '-1',
        ...input(musicPath),
        '-filter_complex',
        '[0:a]volume=0.85[work];[1:a]volume=0.16[music];[work][music]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.93[a]',
        '-map',
        '0:v:0',
        '-map',
        '[a]',
        '-c:v',
        'copy',
        ...audio,
      ]
    : ['-map', '0:v:0', '-map', '0:a:0', '-c', 'copy']
  await convert(
    [
      '-f',
      'concat',
      '-safe',
      '1',
      ...input('shots.txt'),
      ...mix,
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-movflags',
      '+faststart',
      path,
    ],
    cwd,
  )
  return { path, mime: 'video/mp4', extension: 'mp4' }
}
