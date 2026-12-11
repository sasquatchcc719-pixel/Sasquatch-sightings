import { z } from 'zod'

export type StudioFile = {
  file: string
  name: string
  kind: 'video' | 'photo'
  serviceDate?: string
}

export const studioMediaEndpoint = '/api/admin/marketing/content-studio'
export const contentStudioPage = '/admin/marketing/content-studio'
export const studioInputsBucket = 'content-studio-inputs'
export const studioMaximumBytes = 50_000_000
export const studioMaximumFiles = 8
export const studioTitle = z.string().trim().min(1).max(100)
export const studioProjectId = z.uuid()
export const studioTypes = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
} as const
export const studioPhotoSeconds = 6
export const studioTimeline = z
  .array(
    z
      .object({
        file: z.string().min(1).max(300),
        start: z.number().nonnegative(),
        end: z.number().positive(),
      })
      .refine(({ start, end }) => end - start >= 0.5 - 1e-8, {
        message: 'Keep each clip at least half a second long.',
      }),
  )
  .min(1)
  .max(studioMaximumFiles)
export type StudioTimeline = z.infer<typeof studioTimeline>

export const studioInput = z.object({
  name: z.string().trim().min(1).max(180),
  bytes: z.number().int().positive().max(studioMaximumBytes),
})

export function studioContentType(name: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  return Object.hasOwn(studioTypes, extension)
    ? studioTypes[extension as keyof typeof studioTypes]
    : null
}

export const editSelection = z.union([
  z.object({ date: z.iso.date(), project: z.undefined().optional() }),
  z.object({ date: z.undefined().optional(), project: studioProjectId }),
])
export type EditSelection = z.infer<typeof editSelection>

export function studioUrl(selection?: EditSelection) {
  if (!selection) return contentStudioPage
  return `${contentStudioPage}?${selection.project ? `project=${selection.project}` : `date=${selection.date}`}`
}

export function studioFinishedUrl(key: string) {
  return `${contentStudioPage}?${new URLSearchParams({ finished: key })}`
}
