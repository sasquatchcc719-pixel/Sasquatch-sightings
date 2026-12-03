import { z } from 'zod'

export const DAILY_EDIT_URL = '/api/admin/ops/daily-edit'
export const DAILY_EDIT_BUCKET = 'daily-edits'
export const DAILY_EDIT_ROLES = ['owner', 'admin', 'marketing'] as const
export const dailyEditLayouts = z.enum(['framed', 'full'])

export const dailyEditPlan = z.object({
  decision: z.enum(['video', 'photo', 'skip', 'hold']),
  layout: dailyEditLayouts,
  hook: z.string().max(55),
  takeaway: z.string().max(85),
  caption: z.string().max(800),
  track: z.string().nullable(),
  shots: z
    .array(
      z.object({
        asset: z.number().int().nonnegative(),
        start: z.number().nonnegative(),
        end: z.number().nonnegative(),
        keepAudio: z.boolean(),
      }),
    )
    .max(8),
  reason: z.string().max(240),
})

export type EditPlan = z.infer<typeof dailyEditPlan>

export const dailyEditChannels = z.enum(['facebook', 'youtube', 'nextdoor'])
const channelHosts = {
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.watch'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
  nextdoor: ['nextdoor.com', 'www.nextdoor.com'],
}

export const dailyEditCommand = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('generate'),
    revision: z.uuid().nullable(),
    note: z.string().trim().max(350),
  }),
  z.object({
    action: z.literal('rerender'),
    revision: z.uuid(),
    layout: dailyEditLayouts,
    removeMusic: z.boolean(),
  }),
  z.object({ action: z.literal('hold'), revision: z.uuid() }),
  z.object({
    action: z.literal('approve'),
    revision: z.uuid(),
    privacyReviewed: z.literal(true),
  }),
  z
    .object({
      action: z.literal('record-post'),
      revision: z.uuid(),
      channel: dailyEditChannels,
      url: z.url({ protocol: /^https$/ }).max(1500),
      inquiries: z.number().int().nonnegative().max(100_000),
      booked: z.number().int().nonnegative().max(100_000),
      referrals: z.number().int().nonnegative().max(100_000),
    })
    .refine(
      (post) => {
        const url = new URL(post.url)
        return (
          !url.username &&
          !url.password &&
          channelHosts[post.channel].includes(url.hostname)
        )
      },
      { message: 'Enter a post link from the selected channel.' },
    ),
])

export type EditCommand = z.infer<typeof dailyEditCommand>
export type OrganicPost = Pick<
  Extract<EditCommand, { action: 'record-post' }>,
  'url' | 'inquiries' | 'booked' | 'referrals'
>
export type OrganicPosts = Partial<
  Record<z.infer<typeof dailyEditChannels>, OrganicPost>
>

export type DailyEditStatus =
  | 'queued'
  | 'processing'
  | 'review'
  | 'approved'
  | 'held'
  | 'skipped'
  | 'failed'

export type DailyEditView = {
  revision: string
  status: DailyEditStatus
  retryable: boolean
  plan: Pick<
    EditPlan,
    'decision' | 'layout' | 'hook' | 'takeaway' | 'caption'
  > | null
  message: string | null
  posts: OrganicPosts
}
