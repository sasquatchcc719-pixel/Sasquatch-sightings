import { z } from 'zod'
import { studioTimeline } from './studio-shared'

export const DAILY_EDIT_URL = '/api/admin/ops/daily-edit'
export const DAILY_EDIT_BUCKET = 'daily-edits'
export const youtubeCoverFormat = z.enum(['landscape', 'short'])
export const youtubeCoverBrief = z.string().trim().max(250)
export type YouTubeCoverFormat = z.infer<typeof youtubeCoverFormat>

export function youtubeCoverPath(artifact: string, format: YouTubeCoverFormat) {
  return `${artifact}.youtube-${format}.jpg`
}

export const DAILY_EDIT_CHARACTER_PATH = '/proudsquatch-cutout.png'
export const DAILY_EDIT_BRAND_ASSETS = [
  { label: 'Sasquatch logo', path: '/sasquatch-website-logo.png' },
  { label: 'Sasquatch logo · vector', path: '/sasquatch-logo.svg' },
  { label: 'Sasquatch character', path: DAILY_EDIT_CHARACTER_PATH },
] as const
export const DAILY_EDIT_MUSIC_URL = `${DAILY_EDIT_URL}/music`
export const DAILY_EDIT_ROLES = ['owner', 'admin', 'marketing'] as const
export const dailyEditLayouts = z.enum(['framed', 'full', 'caption'])
export type DailyEditLayout = z.infer<typeof dailyEditLayouts>
export const dailyEditLayoutLabels: Record<DailyEditLayout, string> = {
  full: 'Full-screen action',
  framed: 'Framed story',
  caption: 'Caption panel',
}
export const MAX_EDIT_DURATION = 40
export const MAX_FRAME_CHANGES = 12
export const frameChanges = z
  .array(
    z.object({
      at: z.number().positive().max(40),
      layout: dailyEditLayouts,
    }),
  )
  .max(MAX_FRAME_CHANGES)
export type FrameChange = z.infer<typeof frameChanges>[number]
export const dissolveTimes = z
  .array(z.number().positive().max(40))
  .max(MAX_FRAME_CHANGES + 7)
export const musicStartSeconds = z.number().min(0).max(3600)
export const MAX_TIMED_TEXT = 6
export const MAX_TIMED_TEXT_LENGTH = 64
export const MAX_EDIT_HOOK_LENGTH = 55
export const MAX_EDIT_TAKEAWAY_LENGTH = 85
export const MAX_POST_CAPTION_LENGTH = 800
export const MAX_VOICEOVER_LENGTH = 240
export const voiceoverVoice = z.enum([
  'meridian',
  'gleam',
  'vesper',
  'marin',
  'pearl',
  'cedar',
])
export type VoiceoverVoice = z.infer<typeof voiceoverVoice>
export const voiceoverVoiceLabels: Record<VoiceoverVoice, string> = {
  meridian: 'Meridian · Harry’s phone voice',
  gleam: 'Gleam',
  vesper: 'Vesper',
  marin: 'Marin',
  pearl: 'Pearl',
  cedar: 'Cedar',
}
export const voiceoverInput = z.object({
  script: z.string().trim().min(1).max(MAX_VOICEOVER_LENGTH),
  voice: voiceoverVoice.default('meridian'),
  at: z.number().min(0).max(MAX_EDIT_DURATION),
})
export type VoiceoverInput = z.infer<typeof voiceoverInput>
const voiceoverTake = z.object({
  revision: z.uuid(),
  id: z.uuid(),
  duration: z.number().positive().max(MAX_EDIT_DURATION),
})
export type VoiceoverTake = z.infer<typeof voiceoverTake>
export function voiceoverTakePath(
  date: string,
  { revision, id }: VoiceoverTake,
) {
  return `narration/${date}/${revision}/${id}.mp3`
}
export const voiceoverView = voiceoverInput.extend({
  duration: voiceoverTake.shape.duration.optional(),
})
export const textEntrance = z.enum([
  'none',
  'drop',
  'slide-from-left',
  'slide-from-right',
  'rise',
  'fade',
])
export type TextEntrance = z.infer<typeof textEntrance>
export const textEntranceLabels: Record<TextEntrance, string> = {
  none: 'Still',
  drop: 'Drop in',
  'slide-from-left': 'Slide in from left',
  'slide-from-right': 'Slide in from right',
  rise: 'Rise in',
  fade: 'Fade in',
}
export const timedText = z
  .array(
    z.object({
      start: z.number().min(0).max(40),
      end: z.number().positive().max(40),
      text: z.string().trim().min(1).max(MAX_TIMED_TEXT_LENGTH),
      animation: textEntrance.optional(),
    }),
  )
  .max(MAX_TIMED_TEXT)
export type TimedText = z.infer<typeof timedText>[number]

export const clipEffectLabels = {
  zoom: 'Detail zoom',
  shadows: 'Lift shadows',
} as const
export const clipEffects = z
  .array(
    z.object({
      clip: z.number().int().min(1).max(8),
      zoom: z.boolean(),
      shadows: z.boolean(),
    }),
  )
  .max(8)
export type ClipEffect = z.infer<typeof clipEffects>[number]
export const editCutaway = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,80}$/),
  at: z.number().min(0).max(40),
  from: z.number().min(0).max(120),
  duration: z.number().min(0.5).max(4),
})
export type EditCutaway = z.infer<typeof editCutaway>

export const editableShot = z.object({
  clip: z.number().int().min(1).max(8),
  start: z.number().nonnegative(),
  end: z.number().positive(),
})
export type EditableShot = z.infer<typeof editableShot>

export type ReviewShot = EditableShot & { sourceDuration?: number }

export const editChange = z.object({
  summary: z.string().max(240),
  at: z.number().min(0).max(40),
})
export type EditChange = z.infer<typeof editChange>

export const dailyEditPlan = z.object({
  manual: z.literal(true).optional(),
  decision: z.enum(['video', 'photo', 'skip', 'hold']),
  layout: dailyEditLayouts,
  frames: frameChanges.optional(),
  dissolves: dissolveTimes.optional(),
  timedText: timedText.optional(),
  voiceover: voiceoverInput
    .extend({ take: voiceoverTake.optional() })
    .nullable()
    .optional(),
  clipEffects: clipEffects.optional(),
  cutaway: editCutaway.nullable().optional(),
  brandCharacter: z.boolean().optional(),
  thumbnailBrief: youtubeCoverBrief.optional(),
  cover: z
    .object({
      headline: z.string().trim().min(1).max(40),
      asset: z.number().int().nonnegative(),
      at: z.number().nonnegative(),
      focus: z.object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
      }),
    })
    .nullable()
    .optional(),
  hook: z.string().max(MAX_EDIT_HOOK_LENGTH),
  takeaway: z.string().max(MAX_EDIT_TAKEAWAY_LENGTH),
  caption: z.string().max(MAX_POST_CAPTION_LENGTH),
  track: z.string().nullable(),
  musicStart: musicStartSeconds.optional(),
  shots: z
    .array(
      z.object({
        asset: z.number().int().nonnegative(),
        start: z.number().nonnegative(),
        end: z.number().nonnegative(),
      }),
    )
    .max(8),
  reason: z.string().max(240),
})

type EditPlanContent = z.infer<typeof dailyEditPlan>
export const DAILY_EDITS_TABLE = 'ops_daily_edits'

export type EditSource = (
  | {
      appointmentId: string
      permissionAt: string
      projectId?: never
      serviceDate?: string
    }
  | {
      projectId: string
      appointmentId?: never
      permissionAt?: never
      serviceDate?: never
    }
) & {
  file: string
  kind: 'photo' | 'video'
  duration?: number
}
export type EditPlan = EditPlanContent & {
  change?: EditChange
  hasThumbnails?: boolean
  hasYouTubeCovers?: boolean
  nanoBananaCovers?: YouTubeCoverFormat[]
  undo?: {
    plan: EditPlanContent
    sources: EditSource[]
    artifact: string
    removeMusic: boolean
    musicSlot: number | null
    hasThumbnails?: boolean
    hasYouTubeCovers?: boolean
    nanoBananaCovers?: YouTubeCoverFormat[]
  }
}

export const dailyEditChannels = z.enum(['facebook', 'youtube', 'nextdoor'])
const channelHosts = {
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.watch'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
  nextdoor: ['nextdoor.com', 'www.nextdoor.com'],
}

export const dailyFramingInput = z.object({
  revision: z.uuid(),
  layout: dailyEditLayouts,
  shots: z.array(editableShot).min(1).max(8).optional(),
  frames: frameChanges.optional(),
  dissolves: dissolveTimes.optional(),
  timelineDissolves: dissolveTimes.optional(),
  thumbnailBrief: youtubeCoverBrief.optional(),
  brandCharacter: z.boolean().optional(),
  timedText: timedText.optional(),
  voiceover: voiceoverInput.nullable().optional(),
  clipEffects: clipEffects.optional(),
  cutaway: editCutaway.nullable().optional(),
  story: z
    .object({
      hook: z.string().trim().max(MAX_EDIT_HOOK_LENGTH),
      takeaway: z.string().trim().max(MAX_EDIT_TAKEAWAY_LENGTH),
      caption: z.string().trim().max(MAX_POST_CAPTION_LENGTH),
    })
    .partial()
    .optional(),
  removeMusic: z.boolean(),
  musicTrack: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),
  musicStart: musicStartSeconds.optional(),
})
export type DailyEditLibrary = {
  music: { id: string; title: string }[]
  cutaways: { id: string; title: string; durationSeconds: number }[]
}

export type DailyFramingInput = z.infer<typeof dailyFramingInput>

export const dailyEditCommand = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('generate'),
    revision: z.uuid().nullable(),
    note: z.string().trim().max(350),
  }),
  z.object({
    action: z.literal('assemble'),
    revision: z.uuid(),
    shots: studioTimeline,
  }),
  dailyFramingInput.extend({ action: z.literal('rerender') }),
  z.object({ action: z.literal('undo'), revision: z.uuid() }),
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
  canUndo?: boolean
  change?: EditChange
  plan:
    | (Pick<
        EditPlan,
        'decision' | 'layout' | 'hook' | 'takeaway' | 'caption' | 'manual'
      > & {
        frames: FrameChange[]
        dissolves: number[]
        timedText: TimedText[]
        voiceover?: z.infer<typeof voiceoverView>
        clipEffects: ClipEffect[]
        cutaway: EditCutaway | null
        hasThumbnails?: boolean
        hasYouTubeCovers?: boolean
        brandCharacter?: boolean
        thumbnailBrief?: string
        nanoBananaCovers?: YouTubeCoverFormat[]
        shots: ReviewShot[]
        cuts: number[]
        duration: number
        musicMuted: boolean
        musicTrack: string | null
        musicStart: number
      })
    | null
  message: string | null
  posts: OrganicPosts
}
