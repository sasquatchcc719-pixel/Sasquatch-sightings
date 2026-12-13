import { z } from 'zod'
import { harryChatLink } from './routine-calendar'

export const harryActivityPath = '/admin/ai/harry/activity'
const timestamp = z.iso.datetime({ offset: true })
const item = z.strictObject({
  id: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(800).optional(),
  url: harryChatLink.optional(),
})

export const harryActivity = z.strictObject({
  attention: z
    .array(
      item.extend({
        status: z.enum(['approval', 'question', 'blocked']),
        updatedAt: timestamp.optional(),
      }),
    )
    .max(100),
  work: z
    .array(
      item.extend({
        status: z.enum(['running', 'waiting', 'blocked']),
        updatedAt: timestamp.optional(),
      }),
    )
    .max(100),
  runs: z
    .array(
      item.extend({
        status: z.enum([
          'completed',
          'failed',
          'running',
          'no_update',
          'unknown',
        ]),
        at: timestamp,
      }),
    )
    .max(200),
  coverageNote: z.string().trim().min(1).max(400).nullable().optional(),
})
export const harryActivityInput = z
  .strictObject({
    observedAt: timestamp,
    complete: z.boolean(),
    activity: harryActivity.omit({ coverageNote: true }).partial(),
    coverageNote: z.string().trim().min(1).max(400).optional(),
  })
  .refine(
    ({ complete, activity, coverageNote }) => {
      const supplied = Object.keys(activity).length
      return complete ? supplied === 3 : Boolean(coverageNote && supplied)
    },
    {
      message:
        'Provide all three activity lists when complete, or verified lists and a source-coverage note.',
    },
  )

export type HarryActivity = z.infer<typeof harryActivity>
