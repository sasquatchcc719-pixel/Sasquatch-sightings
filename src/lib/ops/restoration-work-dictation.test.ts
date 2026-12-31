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
          ...['TRID', 'TRIDA'].map((code) => ({
            code,
            unit: 'LF',
            description: 'Trim - Detach',
            concept_label: 'Trim - Detach',
            concept_code: 'TRID',
            unit_price: code === 'TRID' ? 1.12 : 1.67,
            is_enabled: true,
            is_heavy: false,
            after_hours: code === 'TRIDA',
            water_category: null,
          })),
          ...['ESRVD', 'ESRV'].map((code) => ({
            code,
            unit: 'EA',
            description: 'Emergency service call',
            unit_price: code === 'ESRVD' ? 197.29 : 295.92,
            is_enabled: true,
            is_heavy: false,
            water_category: null,
          })),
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
  it('prices the two bedroom casing legs once and keeps the visit note', async () => {
    const transcript =
      'took out two casing from the door to the bedroom like two legs, 2 7-foot pieces'
    const result = await parseRestorationLines(db, {
      ...params,
      transcript,
      includeVisitNote: true,
    })
    expect(result).toMatchObject({
      ok: true,
      unmatched: [],
      lines: [
        { conceptCode: 'TRID', code: 'TRID', quantity: 14, unitPrice: 1.12 },
      ],
      visitNote: [expect.stringMatching(/bedroom/i)],
    })
  })

  it.each([
    ['detach two seven-foot casings', 14],
    ['Detach door trim, 2 legs at 7 feet each', 14],
    ['add 17.5 LF of casing', 17.5],
    ['Detached 2 casing legs, 14 LF total', 14],
    ['Detached 2 casing legs, 14 linear feet', 14],
    ['Detached two casing legs, 7 ft each', 14],
    ['detach 2 casings', null],
    ['casing detach', null],
  ] as const)('uses only measured LF for %s', async (transcript, quantity) => {
    const result = await parseRestorationLines(db, {
      transcript,
      context: { waterCategory: 1, afterHours: true },
    })
    expect(result).toMatchObject({
      ok: true,
      unmatched: [],
      lines: [{ code: 'TRIDA', quantity, unitPrice: 1.67 }],
    })
  })

  it('checks the length of casing within a mixed scan even when the model reports the piece count', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test')
    try {
      for (const [heard, expected] of [
        ['two 7-foot door casings', 14],
        ['two casings', null],
      ] as const) {
        respond(
          [],
          [
            {
              concept_id: 'TRID',
              heard,
              quantity: 2,
              confident: true,
              days: null,
            },
            {
              concept_id: 'BASE',
              heard: 'baseboard',
              quantity: 8,
              confident: true,
              days: null,
            },
          ],
        )
        const result = await parseRestorationLines(db, {
          ...params,
          transcript: 'Detached ' + heard + ' and removed 8 feet of baseboard.',
        })
        expect(result).toMatchObject({
          lines: [
            { code: 'TRID', quantity: expected },
            { code: 'BASE', quantity: 8 },
          ],
        })
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('leaves exclusions and mixed work to the full scan', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test')
    try {
      respond(
        ['Removed baseboard.'],
        [
          {
            concept_id: 'BASE',
            heard: 'removed baseboard',
            quantity: 8,
            confident: true,
            days: null,
          },
        ],
      )
      const result = await parseRestorationLines(db, {
        ...params,
        transcript: 'Do not detach casing. Removed 8 feet of baseboard.',
        includeVisitNote: true,
      })
      expect(result).toMatchObject({ lines: [{ code: 'BASE', quantity: 8 }] })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it.each([
    ['Emergency service fee', false, 'ESRVD', 197.29],
    ['Add the emergency service fee.', true, 'ESRV', 295.92],
    ['Emergency service call', false, 'ESRVD', 197.29],
    ['emergency service fee after hours', true, 'ESRV', 295.92],
  ] as const)(
    'matches "%s" directly without drafting a note',
    async (transcript, afterHours, code, unitPrice) => {
      const calls = create.mock.calls.length
      const result = await parseRestorationLines(db, {
        transcript,
        context: { waterCategory: 2, afterHours },
        includeVisitNote: true,
      })
      expect(result).toMatchObject({
        ok: true,
        lines: [
          { conceptCode: 'ESRVD', code, unitPrice, unit: 'EA', quantity: 1 },
        ],
        unmatched: [],
        visitNote: [],
      })
      expect(create).toHaveBeenCalledTimes(calls)
      if (result.ok) {
        expect(result.lines[0].variantCodes).toEqual(
          expect.arrayContaining(['ESRVD', 'ESRV']),
        )
      }
    },
  )

  it('keeps corrections and mixed work in the full scan', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test')
    try {
      respond(['Closet still wet.'])
      const skip = await parseRestorationLines(db, {
        ...params,
        transcript: 'Do not add the emergency service fee. Closet still wet.',
        includeVisitNote: true,
      })
      expect(skip).toMatchObject({
        lines: [],
        visitNote: ['Closet still wet.'],
      })
      respond(
        ['Closet still wet.', 'Add the emergency service fee.'],
        [
          {
            concept_id: 'ESRVD',
            heard: 'emergency service fee',
            quantity: 1,
            days: null,
            confident: true,
          },
        ],
      )
      const both = await parseRestorationLines(db, {
        ...params,
        transcript: 'Add the emergency service fee. Closet still wet.',
        includeVisitNote: true,
      })
      expect(both).toMatchObject({
        lines: [{ code: 'ESRVD', unitPrice: 197.29 }],
        visitNote: ['Closet still wet.'],
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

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
