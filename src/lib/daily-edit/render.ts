import { studioPhotoSeconds } from './studio-shared'
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import {
  cropYouTubeFrame,
  finishNanoBananaCover,
  makeYouTubeCover,
} from './youtube-thumbnails'
import { generateNanoBananaCover } from './nano-banana'
import {
  dissolveWindows,
  EDIT_FPS,
  framingBounds,
  shotFraming,
} from './framing'
import {
  DAILY_EDIT_CHARACTER_PATH,
  dailyEditLayoutLabels,
  type DailyEditLayout,
  type EditPlan,
  type TextEntrance,
} from './shared'

const exec = promisify(execFile)
const width = 720
const height = 1280
const entranceFrames = 12
const entranceOffset = {
  drop: [0, -44],
  'slide-from-left': [-40, 0],
  'slide-from-right': [40, 0],
  rise: [0, 36],
} satisfies Record<Exclude<TextEntrance, 'none' | 'fade'>, [number, number]>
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

export async function studioPhotoClip(
  cwd: string,
  path: string,
  index: number,
) {
  const frame = join(cwd, `studio-photo-${index}.jpg`)
  const video = join(cwd, `studio-photo-${index}.mp4`)
  await sharp(path)
    .rotate()
    .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#000' })
    .jpeg()
    .toFile(frame)
  await convert(
    [
      '-protocol_whitelist',
      'file,pipe',
      '-loop',
      '1',
      '-i',
      frame,
      '-t',
      String(studioPhotoSeconds),
      '-vf',
      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-pix_fmt',
      'yuv420p',
      video,
    ],
    cwd,
  )
  return inspectAsset(video, 'video')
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
  path: string,
  logo: Buffer,
  plan: EditPlan,
  layout: DailyEditLayout,
  wideFrame: boolean,
  first: boolean,
  last: boolean,
  storyText?: string,
  animateText = false,
) {
  const framed = layout === 'framed'
  const caption = layout === 'caption'
  const title = first ? plan.hook : ''
  const lesson = storyText ?? (last ? plan.takeaway : '')
  const labels = [
    {
      value: title,
      y: caption ? 948 : framed ? (wideFrame ? 347 : 159) : 240,
      size: 48,
      max: 24,
      rows: 2,
    },
    {
      value: lesson,
      y: caption
        ? title
          ? 1090
          : 956
        : framed
          ? wideFrame
            ? 890
            : 1122
          : 1017,
      size: 35,
      max: 34,
      rows: 3,
    },
  ]
  const [openingText, closingText] = labels.map(
    ({ value, y, size, max, rows }) => {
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
    },
  )
  const boxes = caption
    ? '<rect x="0" y="850" width="720" height="430" fill="#12231e"/><rect x="46" y="877" width="76" height="5" rx="2" fill="#85e2a1"/>'
    : framed
      ? ''
      : `
    ${title ? '<rect x="30" y="181" width="660" height="166" rx="18" fill="#0a1511" fill-opacity=".86"/>' : ''}
    ${lesson ? '<rect x="30" y="967" width="660" height="186" rx="18" fill="#0a1511" fill-opacity=".86"/>' : ''}
  `
  const svg = (content: string) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`,
    )
  const graphic = svg(`
    <rect x="30" y="27" width="208" height="88" rx="14" fill="#f4f1e6"/>
    ${boxes}
    ${framed ? `<rect x="46" y="${wideFrame ? 421 : 222}" width="76" height="5" rx="2" fill="#85e2a1"/>` : ''}
    ${openingText}
    ${animateText ? '' : closingText}
  `)
  const poster = sharp(graphic)
    .composite([{ input: logo, left: 46, top: 37 }])
    .png()
    .toFile(path)
  const textPath = animateText ? path.replace(/\.png$/, '-text.png') : undefined
  await Promise.all([
    poster,
    ...(textPath ? [sharp(svg(closingText)).png().toFile(textPath)] : []),
  ])
  return { path, textPath }
}

function animateOverlay(
  entrance: { style: Exclude<TextEntrance, 'none'>; elapsedFrames: number },
  frames: number,
  stream: number,
  position: number,
  output: string,
) {
  const { style, elapsedFrames } = entrance
  const layer = `[layer${position}]`
  if (style === 'fade') {
    // Offset the fade clock before restoring the span's local timestamps.
    return `[${stream}:v]loop=loop=-1:size=1:start=0,trim=end_frame=${frames},format=rgba,settb=1/${EDIT_FPS},setpts=N+${elapsedFrames},fade=t=in:st=0:d=${entranceFrames / EDIT_FPS}:alpha=1,setpts=PTS-STARTPTS[fade${position}];${layer}[fade${position}]overlay=format=auto${output}`
  }
  // Ease into place from the cue's start, including across a cut or layout change.
  const [x, y] = entranceOffset[style]
  const remaining = `pow(max(0,1-(t*${EDIT_FPS}+${elapsedFrames})/${entranceFrames}),3)`
  return `${layer}[${stream}:v]overlay=x='${x}*${remaining}':y='${y}*${remaining}':format=auto${output}`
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

function videoFrame(
  layout: DailyEditLayout,
  asset: LocalAsset,
  wideFrame: boolean,
) {
  if (layout === 'caption') {
    return asset.portrait
      ? 'scale=720:850:force_original_aspect_ratio=increase:force_divisible_by=2:reset_sar=1,crop=720:850,pad=720:1280:0:0:color=0x12231e'
      : 'scale=720:850:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=720:1280:(ow-iw)/2:85+(850-ih)/2:color=0x12231e'
  }
  if (layout === 'framed') {
    return wideFrame
      ? 'scale=628:382:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=720:1280:(ow-iw)/2:452+(382-ih)/2:color=0x12231e'
      : 'scale=628:820:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,pad=720:1280:(ow-iw)/2:246+(820-ih)/2:color=0x12231e'
  }
  return 'scale=720:1280:force_original_aspect_ratio=increase:force_divisible_by=2:reset_sar=1,crop=720:1280'
}

function dissolveFilter(
  windows: ReturnType<typeof dissolveWindows>,
  frameCount: number,
) {
  const boundaries = [0, ...windows.map(({ at }) => at), frameCount]
  const sections = boundaries.slice(1).map((end, index) => {
    // Extend each side into the blend, keeping the edit's boundaries and length.
    const start = boundaries[index]
    const head = windows[index - 1]?.half ?? 0
    const tail = windows[index]?.half ?? 0
    return `[part${index}]trim=start_frame=${start}:end_frame=${end},tpad=start=${head}:start_mode=clone:stop=${tail}:stop_mode=clone,settb=1/${EDIT_FPS},setpts=N[span${index}]`
  })
  const seconds = (frames: number) => (frames / EDIT_FPS).toFixed(7)
  const blends = windows.map(({ at, half }, index) => {
    const prior = index === 0 ? '[span0]' : `[blend${index - 1}]`
    return `${prior}[span${index + 1}]xfade=transition=fade:duration=${seconds(half * 2)}:offset=${seconds(at - half)}[blend${index}]`
  })
  return [
    `[0:v]fps=${EDIT_FPS},format=yuv444p,split=${sections.length}${sections.map((_, index) => `[part${index}]`).join('')}`,
    ...sections,
    ...blends,
    `[blend${blends.length - 1}]format=yuv420p[v]`,
  ].join(';')
}

export async function renderEdit(
  cwd: string,
  plan: EditPlan,
  assets: LocalAsset[],
  logoPath: string,
  musicPath?: string,
  cutawayAsset?: LocalAsset,
  voiceoverPath?: string,
) {
  if (plan.cutaway && !cutawayAsset)
    throw new Error('The selected cutaway is missing.')
  if (plan.voiceover && (!plan.voiceover.take || !voiceoverPath))
    throw new Error('The selected voiceover is missing.')
  const logo = await sharp(logoPath)
    .trim()
    .resize({ width: 175, height: 65, fit: 'inside' })
    .png()
    .toBuffer()
  const wideFrame = plan.shots.some((shot) => !assets[shot.asset].portrait)
  const framing = shotFraming(plan)
  const clips = []
  for (const [index, shot] of plan.shots.entries()) {
    const asset = assets[shot.asset]
    const effect = plan.clipEffects?.find(({ clip }) => clip === index + 1)
    const adjustments = [
      effect?.zoom ? 'crop=trunc(iw/2.3)*2:trunc(ih/2.3)*2,' : '',
      effect?.shadows ? 'eq=gamma=1.14:gamma_weight=0.55,' : '',
    ].join('')
    const spans = framing[index]
    const multiple = spans.length > 1
    const referenceSpans: number[] = []
    const jobSpans: number[] = []
    spans.forEach(({ referenceFrame }, position) => {
      const positions = referenceFrame === undefined ? jobSpans : referenceSpans
      positions.push(position)
    })
    const splitVideo = multiple || referenceSpans.length > 0
    const branch = (stream: number, positions: number[]) => {
      if (!positions.length) return []
      const split = positions.length > 1 ? `,split=${positions.length}` : ''
      return [
        `[${stream}:v]fps=${EDIT_FPS}${split}${positions.map((pos) => `[part${pos}]`).join('')}`,
      ]
    }
    const posters = await Promise.all(
      spans.map(({ layout, text, referenceFrame, entrance }, span) =>
        overlay(
          join(cwd, `overlay-${index}-${span}.png`),
          logo,
          plan,
          layout,
          wideFrame ||
            (referenceFrame !== undefined && !cutawayAsset?.portrait),
          index === 0,
          index === plan.shots.length - 1,
          text,
          entrance !== undefined && entrance.elapsedFrames < entranceFrames,
        ),
      ),
    )
    const textInputs: string[] = []
    const textStreams = posters.map(({ textPath }) => {
      if (!textPath) return undefined
      textInputs.push(textPath)
      return posters.length + textInputs.length
    })
    const parts = spans.map((span, position) => {
      const reference = span.referenceFrame !== undefined
      const frameAsset = reference ? cutawayAsset! : asset
      const start = span.referenceFrame ?? span.start
      const end = start + span.end - span.start
      const split = splitVideo
        ? `[part${position}]trim=start_frame=${start}:end_frame=${end},setpts=PTS-STARTPTS,`
        : '[0:v]'
      const output = multiple ? `[piece${position}]` : '[v]'
      const stream = textStreams[position]
      const base = `${split}${frameAsset.hdr ? hdrToSdr : ''}${reference ? '' : adjustments}${videoFrame(span.layout, frameAsset, wideFrame || (reference && !frameAsset.portrait))},format=yuv420p[base${position}];[base${position}][${position + 1}:v]overlay=format=auto`
      return stream !== undefined && span.entrance
        ? `${base}[layer${position}];${animateOverlay(span.entrance, end - start, stream, position, output)}`
        : `${base}${output}`
    })
    const filters = [
      ...(splitVideo ? branch(0, jobSpans) : []),
      ...branch(posters.length + textInputs.length + 1, referenceSpans),
      ...parts,
      ...(multiple
        ? [
            `${spans.map((_, n) => `[piece${n}]`).join('')}concat=n=${spans.length}:v=1:a=0[v]`,
          ]
        : []),
    ].join(';')
    const inputs = [
      '-ss',
      String(shot.start),
      ...captureInput(asset.path),
      ...posters.flatMap(({ path }) => input(path)),
      ...textInputs.flatMap(input),
      ...(referenceSpans.length && cutawayAsset
        ? captureInput(cutawayAsset.path)
        : []),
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
    await convert(
      [
        ...inputs,
        ...filtersAndMetadata,
        '-an',
        '-t',
        String(spans.at(-1)!.end / EDIT_FPS),
        '-r',
        String(EDIT_FPS),
        ...encode,
        name,
      ],
      cwd,
    )
    clips.push(`file '${name}'`)
  }
  await writeFile(join(cwd, 'shots.txt'), clips.join('\n'))
  const path = join(cwd, 'daily-edit.mp4')
  const duration = framingBounds(plan.shots).duration
  const windows = dissolveWindows(plan)
  const frameCount = Math.round(duration * EDIT_FPS)
  const characterPath = plan.brandCharacter
    ? join(dirname(logoPath), DAILY_EDIT_CHARACTER_PATH)
    : null
  const filters = windows.length ? [dissolveFilter(windows, frameCount)] : []
  const mapVideo = windows.length || characterPath ? '[v]' : '0:v:0'
  let audioMap: string[]
  if (characterPath) {
    const character = `${1 + Number(!!musicPath) + Number(!!voiceoverPath)}:v`
    const base = windows.length ? 'v' : '0:v'
    filters.push(
      `[${character}]scale=-1:106[mascot]`,
      `[${base}][mascot]overlay=x=main_w-overlay_w-42:y=40:enable='gte(t,${duration - 2})'[branded]`,
    )
  }
  const video = [
    '-map',
    characterPath ? '[branded]' : mapVideo,
    ...(mapVideo === '0:v:0'
      ? ['-c:v', 'copy']
      : ['-frames:v', String(frameCount), ...encode]),
  ]
  const fades = `afade=t=in:d=0.12,afade=t=out:st=${Math.max(0, duration - 0.35)}:d=0.35`
  const limiter = 'alimiter=limit=0.93:level=0:latency=1'
  const voiceover = plan.voiceover
  if (voiceoverPath && voiceover?.take) {
    const voice = musicPath ? '2:a:0' : '1:a:0'
    const startMs = Math.round(voiceover.at * 1000)
    const end = startMs / 1000 + voiceover.take.duration
    filters.push(
      `[${voice}]adelay=${startMs}:all=1,apad,atrim=duration=${duration}[voice]`,
    )
    if (musicPath) {
      const start = startMs / 1000
      const ramp = '0.18'
      const fadeDown = `min(1,max(0,1+(t-${start})/${ramp}))`
      const fadeUp = `min(1,max(0,1+(${end}-t)/${ramp}))`
      filters.push(
        `[1:a:0]${fades},volume='1-0.76*${fadeDown}*${fadeUp}':eval=frame[bed]`,
        `[voice][bed]amix=inputs=2:duration=first:normalize=0,${limiter}[mix]`,
      )
    }
    audioMap = [
      '-map',
      musicPath ? '[mix]' : '[voice]',
      '-t',
      String(duration),
      ...audio,
    ]
  } else {
    audioMap = musicPath
      ? [
          '-map',
          '1:a:0',
          '-af',
          `${fades},alimiter=limit=0.93:level=0`,
          '-shortest',
          ...audio,
        ]
      : ['-an']
  }
  await convert(
    [
      '-f',
      'concat',
      '-safe',
      '1',
      ...input('shots.txt'),
      ...(musicPath
        ? [
            '-stream_loop',
            '-1',
            '-ss',
            String(plan.musicStart ?? 0),
            ...input(musicPath),
          ]
        : []),
      ...(voiceoverPath ? input(voiceoverPath) : []),
      ...(characterPath ? input(characterPath) : []),
      ...(filters.length
        ? ['-filter_complex_threads', '1', '-filter_complex', filters.join(';')]
        : []),
      ...video,
      ...audioMap,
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

export async function encodeVoiceover(
  cwd: string,
  pcm: Buffer,
  sampleRate: number,
) {
  const raw = join(cwd, 'narration.pcm')
  const path = join(cwd, 'narration.mp3')
  await writeFile(raw, pcm, { mode: 0o600 })
  await convert(
    [
      '-f',
      's16le',
      '-ar',
      String(sampleRate),
      '-ac',
      '1',
      ...input(raw),
      '-c:a',
      'libmp3lame',
      '-b:a',
      '96k',
      path,
    ],
    cwd,
  )
  return path
}

export async function videoPoster(cwd: string, path: string) {
  const poster = join(cwd, 'draft-poster.jpg')
  await convert(
    [
      '-ss',
      '0.2',
      ...input(path),
      '-vf',
      'scale=360:640',
      '-frames:v',
      '1',
      '-q:v',
      '2',
      poster,
    ],
    cwd,
  )
  return readFile(poster)
}

export async function renderYouTubeCovers(
  cwd: string,
  plan: EditPlan,
  assets: LocalAsset[],
  logoPath: string,
  nanoBananaKey?: string,
) {
  const suggested = plan.cover
  const inCut =
    suggested &&
    plan.shots.some(
      ({ asset, start, end }) =>
        asset === suggested.asset &&
        suggested.at >= start &&
        suggested.at < end,
    )
  const [opening] = plan.shots
  const frame = inCut
    ? suggested
    : { asset: opening.asset, at: (opening.start + opening.end) / 2 }
  const source = assets[frame.asset]
  const path = join(cwd, 'youtube-cover-frame.jpg')
  await convert(
    [
      '-ss',
      frame.at.toFixed(3),
      ...captureInput(source.path),
      '-vf',
      `${source.hdr ? hdrToSdr : ''}scale=1920:1920:force_original_aspect_ratio=decrease,setsar=1`,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      path,
    ],
    cwd,
  )
  const input = await readFile(path)
  const headline = inCut ? suggested.headline : plan.hook
  const focus = inCut ? suggested.focus : undefined
  async function renderCover(format: 'landscape' | 'short') {
    if (nanoBananaKey) {
      try {
        const cropped = await cropYouTubeFrame(input, format, focus)
        const frame = await cropped
          .resize({
            width: 1024,
            height: 1024,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .jpeg({ quality: 85 })
          .toBuffer()
        const result = await generateNanoBananaCover({
          key: nanoBananaKey,
          frame,
          headline,
          brief: plan.thumbnailBrief,
          format,
        })
        const jpeg = await finishNanoBananaCover(result, logoPath, format)
        return { jpeg, nanoBanana: true }
      } catch {
        console.warn('[daily-edit] Nano Banana cover unavailable', format)
      }
    }
    const jpeg = await makeYouTubeCover(
      input,
      headline,
      logoPath,
      format,
      focus,
    )
    return { jpeg, nanoBanana: false }
  }
  const [landscape, short] = await Promise.all([
    renderCover('landscape'),
    renderCover('short'),
  ])
  return { landscape, short }
}

export async function shotThumbnails(cwd: string, plan: EditPlan) {
  const width = 144
  const height = 72
  const tiles = []
  for (const [index, shot] of plan.shots.entries()) {
    const file = join(cwd, `shot-thumbnail-${index}.jpg`)
    await convert(
      [
        '-ss',
        String(Math.min(0.5, (shot.end - shot.start) / 2)),
        ...input(`shot-${index}.mp4`),
        '-vf',
        `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
        '-frames:v',
        '1',
        file,
      ],
      cwd,
    )
    tiles.push({ input: file, left: index * width, top: 0 })
  }
  return sharp({
    create: {
      width: tiles.length * width,
      height,
      channels: 3,
      background: '#101b1a',
    },
  })
    .composite(tiles)
    .jpeg()
    .toBuffer()
}

// One frame from each visible layout or source cut, in playback order.
export async function framingPreview(
  cwd: string,
  path: string,
  plan: EditPlan,
) {
  const { cuts, duration } = framingBounds(plan.shots)
  const times = [
    ...new Set([
      0,
      ...cuts,
      ...(plan.frames ?? []).map(({ at }) => at),
      ...(plan.cutaway
        ? [plan.cutaway.at, plan.cutaway.at + plan.cutaway.duration]
        : []),
      duration,
    ]),
  ].sort((a, b) => a - b)
  const tileWidth = 180
  const tileHeight = 346
  const columns = Math.min(4, times.length - 1)
  const tiles = await Promise.all(
    times.slice(0, -1).map(async (start, index) => {
      const file = join(cwd, `framing-still-${index}.jpg`)
      const at = (start + times[index + 1]) / 2
      const layout =
        plan.frames?.findLast((frame) => frame.at <= at)?.layout ?? plan.layout
      await convert(
        [
          '-ss',
          at.toFixed(4),
          ...input(path),
          '-vf',
          'scale=180:320',
          '-frames:v',
          '1',
          file,
        ],
        cwd,
      )
      const x = (index % columns) * tileWidth
      const y = Math.floor(index / columns) * tileHeight
      return [
        { input: file, left: x, top: y },
        {
          input: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="26"><text x="7" y="17" fill="white" font-size="12" font-family="Arial, sans-serif">${start.toFixed(1)}s · ${dailyEditLayoutLabels[layout]}</text></svg>`,
          ),
          left: x,
          top: y + 320,
        },
      ]
    }),
  )
  return sharp({
    create: {
      width: columns * tileWidth,
      height: Math.ceil(tiles.length / columns) * tileHeight,
      channels: 3,
      background: '#12231e',
    },
  })
    .composite(tiles.flat())
    .jpeg({ quality: 82 })
    .toBuffer()
}
