import sharp from 'sharp'
import type { YouTubeCoverFormat } from './shared'

export const YOUTUBE_COVER_SIZES = {
  landscape: { width: 1280, height: 720 },
  short: { width: 1080, height: 1920 },
} as const

function headlineLines(headline: string) {
  const explicit = headline
    .toUpperCase()
    .split('|')
    .map((line) => line.trim())
    .filter(Boolean)
  if (explicit.length === 2) return explicit
  const words = explicit.join(' ').split(/\s+/).filter(Boolean)
  const choices = words
    .slice(1)
    .map((_, index) => [
      words.slice(0, index + 1).join(' '),
      words.slice(index + 1).join(' '),
    ])
  return (
    choices.sort(
      (a, b) =>
        Math.abs(a[0].length - a[1].length) -
        Math.abs(b[0].length - b[1].length),
    )[0] ?? words
  )
}

function escapeText(value: string) {
  return value.replace(/[&<>]/g, (character) =>
    character === '&' ? '&amp;' : character === '<' ? '&lt;' : '&gt;',
  )
}

async function brandMark(logoPath: string, size: number) {
  // The emblem is at the left edge of the existing 2723 × 1155 brand lockup.
  const circle = Buffer.from(
    `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/></svg>`,
  )
  return sharp(logoPath)
    .extract({ left: 110, top: 130, width: 770, height: 770 })
    .resize(size, size)
    .ensureAlpha()
    .composite([{ input: circle, blend: 'dest-in' }])
    .png()
    .toBuffer()
}

export async function cropYouTubeFrame(
  frame: Buffer,
  format: YouTubeCoverFormat,
  focus = { x: 0.5, y: 0.5 },
) {
  const { width, height } = YOUTUBE_COVER_SIZES[format]
  const source = sharp(frame)
  const { width: sourceWidth, height: sourceHeight } = await source.metadata()
  const cropWidth = Math.round(
    Math.min(sourceWidth, (sourceHeight * width) / height),
  )
  const cropHeight = Math.round(
    Math.min(sourceHeight, (sourceWidth * height) / width),
  )
  const left = Math.max(
    0,
    Math.min(
      sourceWidth - cropWidth,
      Math.round(sourceWidth * focus.x - cropWidth / 2),
    ),
  )
  const top = Math.max(
    0,
    Math.min(
      sourceHeight - cropHeight,
      Math.round(sourceHeight * focus.y - cropHeight / 2),
    ),
  )
  return source.extract({ width: cropWidth, height: cropHeight, left, top })
}

export async function finishNanoBananaCover(
  image: Buffer,
  logoPath: string,
  format: YouTubeCoverFormat,
) {
  const { width, height } = YOUTUBE_COVER_SIZES[format]
  const result = sharp(image, { limitInputPixels: 16_000_000 })
  const metadata = await result.metadata()
  if (
    !['png', 'jpeg', 'webp'].includes(metadata.format ?? '') ||
    metadata.width < 500 ||
    metadata.height < 500 ||
    Math.abs(metadata.width / metadata.height / (width / height) - 1) > 0.03
  )
    throw new Error('Nano Banana returned an invalid cover image.')
  const short = format === 'short'
  const size = short ? 112 : 94
  const left = width - size - (short ? 60 : 40)
  const top = short ? 206 : 36
  return result
    .resize(width, height, { fit: 'cover' })
    .composite([{ input: await brandMark(logoPath, size), left, top }])
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer()
}

export async function makeYouTubeCover(
  frame: Buffer,
  headline: string,
  logoPath: string,
  format: YouTubeCoverFormat,
  focus = { x: 0.5, y: 0.5 },
) {
  const { width, height } = YOUTUBE_COVER_SIZES[format]
  const portrait = format === 'short'
  const markSize = portrait ? 112 : 94
  const markLeft = width - markSize - (portrait ? 60 : 40)
  const markTop = portrait ? 206 : 36
  const lines = headlineLines(headline)
  const maxLength = Math.max(1, ...lines.map((line) => Array.from(line).length))
  const fontSize = Math.min(
    portrait ? 194 : 185,
    Math.floor((portrait ? 1640 : 1350) / maxLength),
  )
  const baseline = portrait ? 465 : 384
  const gradient = portrait
    ? '<linearGradient id="shade" x2="0" y2="1"><stop stop-color="#090b0b" stop-opacity=".82"/><stop offset=".25" stop-color="#090b0b" stop-opacity=".62"/><stop offset=".56" stop-color="#090b0b" stop-opacity="0"/></linearGradient>'
    : '<linearGradient id="shade"><stop stop-color="#090b0b" stop-opacity=".88"/><stop offset=".34" stop-color="#090b0b" stop-opacity=".56"/><stop offset=".73" stop-color="#090b0b" stop-opacity="0"/></linearGradient>'
  const text = lines
    .map((line, index) => {
      const y = baseline + index * fontSize * 0.96
      const color = index === 0 && lines.length > 1 ? '#fffdf6' : '#ffdb3d'
      const value = escapeText(line)
      return `<text y="${y}" fill="${color}">${value}</text>
        <text y="${y}" fill="${color}" stroke="${color}" stroke-width="2">${value}</text>`
    })
    .join('')
  const artwork =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>${gradient}</defs>
    <rect width="${width}" height="${height}" fill="url(#shade)"/>
    <g transform="translate(${portrait ? 68 : 51},0) scale(.84,1)"
      font-family="DejaVu Sans, Arial, sans-serif" font-weight="900"
      font-style="italic" font-size="${fontSize}" letter-spacing="-1.5"
      stroke="#121514" stroke-width="${Math.max(9, fontSize / 9)}"
      stroke-linejoin="round" paint-order="stroke fill">${text}</g>
    <circle cx="${markLeft + markSize / 2}" cy="${markTop + markSize / 2}"
      r="${markSize / 2 + 3}" fill="#121514" stroke="#eee9d9" stroke-width="2"/>
  </svg>`)
  const source = await cropYouTubeFrame(frame, format, focus)
  const mark = await brandMark(logoPath, markSize)
  return source
    .resize(width, height, { fit: 'fill' })
    .composite([
      { input: artwork },
      { input: mark, left: markLeft, top: markTop },
    ])
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer()
}
