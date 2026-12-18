import { expect, it } from 'vitest'
import { jobCaptureMaxBytes, jobCaptureMime } from './job-capture'

it('accepts a 1 GB iPhone video while keeping the photo limit at 50 MB', () => {
  const mime = jobCaptureMime('IMG_6063 3.MOV', '')
  expect(mime).toBe('video/quicktime')
  expect(jobCaptureMaxBytes(mime ?? '')).toBe(1_000_000_000)
  expect(jobCaptureMaxBytes('image/jpeg')).toBe(50_000_000)
})

it('recognizes phone video MIME aliases and keeps unknown formats out', () => {
  expect(jobCaptureMime('pass.mov', 'video/mov')).toBe('video/quicktime')
  expect(jobCaptureMime('pass.m4v', 'video/x-m4v')).toBe('video/mp4')
  expect(jobCaptureMime('pass.mp4', 'text/html')).toBeNull()
})
