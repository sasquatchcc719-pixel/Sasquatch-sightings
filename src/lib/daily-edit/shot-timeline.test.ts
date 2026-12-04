import { describe, expect, it } from 'vitest'
import { framingBounds, normalizeTimedText } from './framing'
import type { EditPlan } from './shared'
import { reviseShots } from './shot-timeline'

const plan: EditPlan = {
  decision: 'video',
  layout: 'full',
  hook: 'Hook',
  takeaway: 'Takeaway',
  caption: 'Caption',
  reason: 'Real job',
  track: null,
  shots: [
    { asset: 0, start: 4, end: 10 },
    { asset: 0, start: 20, end: 24 },
  ],
  frames: [
    { at: 4, layout: 'framed' },
    { at: 6, layout: 'caption' },
  ],
  timedText: [{ start: 7, end: 9, text: 'Look at the brush.' }],
  clipEffects: [{ clip: 2, zoom: true, shadows: false }],
  dissolves: [4, 6],
  cutaway: { id: 'brush', at: 6, from: 2, duration: 3 },
}

describe('daily edit shot revisions', () => {
  it('keeps timed edits on the matching shot when two shots share an asset', () => {
    const revised = reviseShots(plan, [
      { clip: 2, start: 21, end: 24 },
      { clip: 1, start: 4, end: 10 },
    ])
    expect(revised.shots).toEqual([
      { asset: 0, start: 21, end: 24 },
      { asset: 0, start: 4, end: 10 },
    ])
    expect(framingBounds(revised.shots)).toEqual({ cuts: [3], duration: 9 })
    expect(revised.layout).toBe('caption')
    expect(revised.frames).toEqual([
      { at: 3, layout: 'full' },
      { at: 7, layout: 'framed' },
    ])
    expect(revised.dissolves).toEqual([7])
    expect(revised.clipEffects).toEqual([
      { clip: 1, zoom: true, shadows: false },
    ])
    expect(revised.timedText).toEqual([
      { start: 0, end: 2, text: 'Look at the brush.' },
    ])
    expect(revised.cutaway).toEqual({
      id: 'brush',
      at: 0,
      from: 3,
      duration: 2,
    })
  })

  it('keeps one cue across an intact cut and removes cues trimmed below a second', () => {
    const revised = reviseShots(
      {
        ...plan,
        timedText: [
          { start: 0, end: 1, text: 'Trimmed away' },
          { start: 5, end: 8, text: 'Across the cut.' },
        ],
      },
      [
        { clip: 1, start: 5, end: 10 },
        { clip: 2, start: 20, end: 23 },
      ],
    )
    expect(normalizeTimedText(revised.timedText ?? [], 8)).toEqual([
      { start: 4, end: 7, text: 'Across the cut.' },
    ])
  })

  it('rejects invalid lengths, duplicates and extending beyond the current footage', () => {
    const second = { clip: 2, start: 20, end: 24 }
    expect(() => reviseShots(plan, [second, second])).toThrow('exactly once')
    expect(() =>
      reviseShots(plan, [{ clip: 1, start: 3, end: 10 }, second]),
    ).toThrow('inside its current shot')
    expect(() =>
      reviseShots(plan, [{ clip: 1, start: 9.6, end: 10 }, second]),
    ).toThrow('half a second')
    expect(() =>
      reviseShots(plan, [
        { clip: 1, start: 9, end: 10 },
        { ...second, end: 21 },
      ]),
    ).toThrow('four seconds')
  })
})
