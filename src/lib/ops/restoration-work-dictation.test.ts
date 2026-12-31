import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseRestorationLines } from './restoration-line-entry'

const create = vi.hoisted(() => vi.fn())
vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create } }
  },
}))

const db = {
  from: () => ({
    select: () => ({
      eq: () => ({
        data: [
          {
            id: '1',
            code: 'BASE',
            unit: 'LF',
            unit_price: 2,
            concept_code: 'BASE',
            description: 'Remove baseboard',
            concept_label: 'Remove baseboard',
            is_enabled: true,
            water_category: null,
            after_hours: false,
            is_heavy: false,
          },
        ],
      }),
    }),
  }),
} as unknown as SupabaseClient

const params = {
  transcript: 'We removed the bedroom baseboard. Recheck tomorrow.',
  context: { waterCategory: 1 as const, afterHours: false },
}

function respond(note: string[], lines: unknown[] = []) {
  create.mockResolvedValueOnce({
    choices: [
      {
        message: {
          content: JSON.stringify({ lines, unmatched: [], visitNote: note }),
        },
      },
    ],
  })
}

describe('Work scan', () => {
  it('returns field notes and catalog items separately in one scan', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test')
    try {
      respond(
        [
          'Removed bedroom baseboard.',
          'Recheck tomorrow.',
          'Charge $250 for labor.',
        ],
        [
          {
            concept_id: 'BASE',
            heard: 'removed baseboard',
            quantity: 14,
            confident: true,
            days: null,
          },
        ],
      )
      const result = await parseRestorationLines(db, {
        ...params,
        includeVisitNote: true,
      })
      expect(result).toMatchObject({
        ok: true,
        lines: [{ code: 'BASE', quantity: 14, unitPrice: 2 }],
        visitNote: ['Removed bedroom baseboard.', 'Recheck tomorrow.'],
      })
      const request = create.mock.calls.at(-1)![0]
      expect(request.response_format.json_schema.schema.required).toContain(
        'visitNote',
      )
      expect(request.messages[0].content).toContain('billing')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('leaves estimate scans unchanged and handles narrative with no billable line', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test')
    try {
      respond(['Future work.'])
      expect(await parseRestorationLines(db, params)).toEqual({
        ok: true,
        lines: [],
        unmatched: [],
      })
      expect(
        create.mock.calls.at(-1)![0].response_format.json_schema.schema
          .required,
      ).not.toContain('visitNote')
      respond(['The closet was still wet.'])
      expect(
        await parseRestorationLines(db, { ...params, includeVisitNote: true }),
      ).toMatchObject({
        ok: true,
        lines: [],
        visitNote: ['The closet was still wet.'],
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
