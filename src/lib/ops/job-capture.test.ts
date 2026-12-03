import { expect, it } from 'vitest'
import { jobCaptureMaxBytes, jobCaptureMime } from './job-capture'

it('accepts a 193 MB iPhone video while keeping the photo limit at 50 MB', () => {
  const mime = jobCaptureMime('IMG_6063 3.MOV', '')
  expect(mime).toBe('video/quicktime')
  expect(jobCaptureMaxBytes(mime ?? '')).toBe(250_000_000)
  expect(jobCaptureMaxBytes('image/jpeg')).toBe(50_000_000)
})
