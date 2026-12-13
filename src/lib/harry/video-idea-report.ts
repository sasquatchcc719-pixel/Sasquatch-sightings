import { z } from 'zod'

export const harryVideoIdeaRoutineTitle = 'Find new Sasquatch video ideas'

const source = z.strictObject({
  title: z.string().trim().min(1).max(160),
  url: z
    .string()
    .trim()
    .max(2048)
    .pipe(z.url({ protocol: /^https?$/, hostname: z.regexes.domain }))
    .refine((url) => {
      const { username, password, port } = new URL(url)
      return !username && !password && !port
    }, 'Use a public source link.'),
})

export const harryVideoIdeaReport = z.strictObject({
  ideas: z
    .array(
      z.strictObject({
        hook: z.string().trim().min(1).max(240),
        visual: z.string().trim().min(1).max(500),
        why: z.string().trim().min(1).max(400),
        sources: z.array(source).min(1).max(4),
      }),
    )
    .max(3),
  coverageNote: z.string().trim().min(1).max(500).optional(),
})

export const harryVideoIdeaReportInput = harryVideoIdeaReport
  .extend({
    routineId: z.string().trim().min(1).max(160),
    scheduledFor: z.iso.datetime({ offset: true }),
    observedAt: z.iso.datetime({ offset: true }),
  })
  .refine(
    ({ scheduledFor, observedAt }) =>
      Date.parse(scheduledFor) <= Date.parse(observedAt),
    'Use the scheduled run time and the actual collection time after the research.',
  )

export type HarryVideoIdeaReport = z.infer<typeof harryVideoIdeaReport> & {
  routineId: string
  scheduledFor: string
  day: string
}
