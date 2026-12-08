import { resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { makeYouTubeCover } from './youtube-thumbnails'

it('renders branded JPEGs at both sizes and crops around the visual subject', async () => {
  const left = await sharp({
    create: { width: 350, height: 450, channels: 3, background: '#b32020' },
  })
    .png()
    .toBuffer()
  const frame = await sharp({
    create: { width: 800, height: 450, channels: 3, background: '#226f33' },
  })
    .composite([{ input: left, left: 0, top: 0 }])
    .jpeg()
    .toBuffer()
  const logo = resolve('public/sasquatch-website-logo.png')
  const title = 'Tile & grout < deep clean'
  const [regular, short] = await Promise.all([
    makeYouTubeCover(frame, title, logo, 'landscape'),
    makeYouTubeCover(frame, title, logo, 'short', { x: 0.83, y: 0.5 }),
  ])
  expect(await sharp(regular).metadata()).toMatchObject({
    format: 'jpeg',
    width: 1280,
    height: 720,
  })
  expect(await sharp(short).metadata()).toMatchObject({
    format: 'jpeg',
    width: 1080,
    height: 1920,
  })
  const [red, green] = await sharp(short)
    .extract({ left: 5, top: 1600, width: 1, height: 1 })
    .raw()
    .toBuffer()
  expect(green).toBeGreaterThan(red * 2)
  expect(short.length).toBeLessThan(2 * 1024 * 1024)
  expect(regular.length).toBeLessThan(2 * 1024 * 1024)
})
