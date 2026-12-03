import { describe, expect, it } from 'vitest'
import { framingBounds, normalizeFrameChanges, shotFraming } from './framing'
import type { EditPlan } from './shared'

const plan: EditPlan = {
  decision: 'video',
  layout: 'full',
  hook: 'Hook',
  takeaway: 'Takeaway',
  caption: 'Post caption',
  track: null,
  reason: 'Real job',
  shots: [
    { asset: 0, start: 31, end: 37, keepAudio: true },
    { asset: 1, start: 1, end: 5, keepAudio: false },
  ],
}

describe('framing timeline', () => {
  it('keeps the original duration and supports switches both within and at the start of a shot', () => {
    expect(framingBounds(plan.shots)).toEqual({ cuts: [6], duration: 10 })
    expect(
      shotFraming({
        ...plan,
        frames: [
          { at: 2.3, layout: 'framed' },
          { at: 6, layout: 'caption' },
        ],
      }),
    ).toEqual([
      [
        { start: 0, end: 69, layout: 'full' },
        { start: 69, end: 180, layout: 'framed' },
      ],
      [{ start: 0, end: 120, layout: 'caption' }],
    ])
    expect(shotFraming(plan)[0]).toEqual([
      { start: 0, end: 180, layout: 'full' },
    ])
  })

  it('drops redundant switches and rejects edits outside the video or at the same frame', () => {
    expect(
      normalizeFrameChanges(
        'full',
        [
          { at: 2, layout: 'full' },
          { at: 5.8, layout: 'framed' },
        ],
        10,
      ),
    ).toEqual([{ at: 5.8, layout: 'framed' }])
    expect(() =>
      normalizeFrameChanges('full', [{ at: 10, layout: 'framed' }], 10),
    ).toThrow()
    expect(() =>
      normalizeFrameChanges(
        'full',
        [
          { at: 3, layout: 'framed' },
          { at: 3.01, layout: 'caption' },
        ],
        10,
      ),
    ).toThrow()
  })
})
