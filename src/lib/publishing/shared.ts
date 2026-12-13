import { z } from 'zod'

export const publishingPage = '/admin/marketing/publishing'
export const publishingApi = '/api/admin/ops/publishing'
export const channelKey = z.enum([
  'google_business',
  'facebook',
  'instagram',
  'youtube',
  'tiktok',
  'linkedin',
  'snapchat',
  'x',
  'eighth',
])
export const accountLookupChannel = z.enum([
  'google_business',
  'facebook',
  'instagram',
  'youtube',
])
export type AccountLookupChannel = z.infer<typeof accountLookupChannel>
export type AuthorizedPublishingAccount = {
  accountId: string
  label: string
  detail?: string
}
export type Channel = z.infer<typeof channelKey>
export const channelCatalog = {
  google_business: {
    label: 'Google Business Profile',
    composer: 'https://business.google.com/locations',
    hosts: [
      'business.google.com',
      'www.google.com',
      'maps.google.com',
      'local.google.com',
      'search.google.com',
      'posts.gle',
    ],
    direct: ['photo'],
  },
  facebook: {
    label: 'Facebook',
    composer: 'https://business.facebook.com/latest/composer',
    hosts: [
      'facebook.com',
      'www.facebook.com',
      'business.facebook.com',
      'fb.watch',
    ],
    direct: ['photo', 'video'],
  },
  instagram: {
    label: 'Instagram',
    composer: 'https://business.facebook.com/latest/composer',
    hosts: ['instagram.com', 'www.instagram.com', 'business.facebook.com'],
    direct: ['photo', 'video'],
  },
  youtube: {
    label: 'YouTube',
    composer: 'https://studio.youtube.com/',
    hosts: ['youtube.com', 'www.youtube.com', 'studio.youtube.com', 'youtu.be'],
    direct: ['video'],
  },
  tiktok: {
    label: 'TikTok',
    composer: 'https://www.tiktok.com/tiktokstudio/upload',
    hosts: ['www.tiktok.com', 'tiktok.com'],
    direct: [],
  },
  linkedin: {
    label: 'LinkedIn',
    composer: 'https://www.linkedin.com/feed/',
    hosts: ['linkedin.com', 'www.linkedin.com'],
    direct: [],
  },
  snapchat: {
    label: 'Snapchat',
    composer: 'https://profile.snapchat.com/',
    hosts: ['snapchat.com', 'www.snapchat.com', 'profile.snapchat.com'],
    direct: [],
  },
  x: {
    label: 'X',
    composer: 'https://x.com/compose/post',
    hosts: ['x.com', 'www.x.com'],
    direct: [],
  },
  eighth: {
    label: 'Nextdoor',
    composer: 'https://business.nextdoor.com/',
    hosts: [],
    direct: [],
  },
} satisfies Record<
  Channel,
  { label: string; composer: string; hosts: string[]; direct: string[] }
>

export const mediaKind = z.enum(['photo', 'video'])
export const visibility = z.enum(['public', 'private'])
export const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(1500)
  .refine((value) => {
    const url = new URL(value)
    return !url.username && !url.password && !url.port
  }, 'Use an HTTPS link with no credentials.')
export const draftStatus = z.enum([
  'draft',
  'approved',
  'scheduled',
  'sending',
  'processing',
  'live',
  'private',
  'manual',
  'failed',
  'uncertain',
  'held',
])
export const destination = z.object({
  revision: z.uuid(),
  channelLabel: z.string(),
  accountId: z.string(),
  accountLabel: z.string(),
  composerUrl: httpsUrl,
  mode: z.enum(['manual', 'api', 'mock']),
})
export type Destination = z.infer<typeof destination>
export const finishedVideoMaxMb = 150
export const finishedVideoMaxBytes = finishedVideoMaxMb * 1_000_000
export const finishedVideoTitleMaxLength = 100
export const finishedVideoTitle = z
  .string()
  .trim()
  .min(1, 'Enter a name for the video.')
  .max(finishedVideoTitleMaxLength)
  .regex(/^[^\u0000-\u001f\u007f]+$/, 'Use a single line for the video name.')
export const finishedVideoKey = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}_[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}_[a-zA-Z0-9 -]{1,100}\.mp4$/,
    'Choose a finished video from the publishing queue.',
  )
export const finishedVideoSchema = z.object({
  key: finishedVideoKey,
  date: z.iso.date(),
  title: z.string(),
})
export type FinishedVideo = z.infer<typeof finishedVideoSchema>
export const prepareInput = z.object({
  date: z.iso.date().optional(),
  studioProject: z.uuid().optional(),
  sourceRevision: z.uuid().optional(),
  finishedVideo: finishedVideoKey.optional(),
  channel: channelKey,
  mediaKind: mediaKind.optional(),
  title: z.string().trim().max(100).optional(),
  caption: z.string().trim().min(1).max(5000),
  link: httpsUrl.optional(),
  visibility: visibility.optional(),
  test: z.boolean().default(false),
  revision: z.uuid().optional(),
})
export const draftRef = z.object({ id: z.uuid(), revision: z.uuid() })
export const runInput = draftRef.extend({
  at: z.iso.datetime({ offset: true }).optional(),
})
export const destinationInput = z.object({
  channel: channelKey,
  channelLabel: z.string().trim().min(1).max(55).optional(),
  accountId: z.string().trim().min(1).max(170),
  accountLabel: z.string().trim().min(1).max(150),
  composerUrl: httpsUrl,
  mode: z.enum(['manual', 'api']),
})
export const draftViewSchema = z.object({
  id: z.uuid(),
  revision: z.uuid(),
  date: z.iso.date(),
  studioProject: z.uuid().optional(),
  sourceRevision: z.uuid().optional(),
  finishedVideo: finishedVideoKey.optional(),
  channel: channelKey,
  test: z.boolean(),
  mediaKind,
  visibility,
  title: z.string(),
  caption: z.string(),
  link: httpsUrl.nullable(),
  destination: destination.nullable(),
  status: draftStatus,
  schedule: z.string().nullable(),
  platformId: z.string().nullable(),
  permalink: httpsUrl.nullable(),
  message: z.string().nullable(),
  preview: httpsUrl,
  workspace: httpsUrl,
  pack: z
    .object({
      download: httpsUrl,
      caption: z.string(),
      postingScreen: httpsUrl,
    })
    .nullable(),
})
export type DraftView = z.infer<typeof draftViewSchema>
