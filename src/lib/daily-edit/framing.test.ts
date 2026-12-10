import { describe, expect, it } from 'vitest'
import {
  dissolveWindows,
  framingBounds,
  normalizeClipEffects,
  normalizeFrameChanges,
  normalizeTimedText,
  shotFraming,
} from './framing'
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
    { asset: 0, start: 31, end: 37 },
    { asset: 1, start: 1, end: 5 },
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

  it('centers one dissolve on each selected clip or framing boundary', () => {
    expect(dissolveWindows(plan)).toEqual([])
    expect(
      dissolveWindows({
        ...plan,
        frames: [
          { at: 2.3, layout: 'framed' },
          { at: 6, layout: 'caption' },
        ],
        dissolves: [6, 2.301, 6],
      }),
    ).toEqual([
      { at: 69, half: 4 },
      { at: 180, half: 4 },
    ])
    expect(() => dissolveWindows({ ...plan, dissolves: [5] })).toThrow(
      'at a clip cut or a frame change',
    )
  })

  it('shortens a dissolve when a nearby hard cut leaves less room', () => {
    expect(
      dissolveWindows({
        ...plan,
        frames: [{ at: 5.9, layout: 'framed' }],
        dissolves: [6],
      }),
    ).toEqual([{ at: 180, half: 1 }])
  })

  it('keeps timed text visible across layout and clip changes without shifting the edit', () => {
    const text = 'Watch the brush pass.'
    const cues = normalizeTimedText([{ start: 3, end: 7, text }], 10)
    expect(
      shotFraming({
        ...plan,
        frames: [{ at: 4.5, layout: 'framed' }],
        timedText: cues,
      }),
    ).toEqual([
      [
        { start: 0, end: 90, layout: 'full' },
        { start: 90, end: 135, layout: 'full', text },
        { start: 135, end: 180, layout: 'framed', text },
      ],
      [
        { start: 0, end: 30, layout: 'framed', text },
        { start: 30, end: 120, layout: 'framed' },
      ],
    ])
    expect(() =>
      normalizeTimedText([...cues, { start: 6.5, end: 8, text }], 10),
    ).toThrow(/no overlap/)
  })

  it('only allows effects on distinct clips in the current cut', () => {
    const effect = { clip: 2, zoom: true, shadows: false }
    expect(normalizeClipEffects([effect], 2)).toEqual([effect])
    expect(() => normalizeClipEffects([effect, effect], 2)).toThrow()
    expect(() => normalizeClipEffects([effect], 1)).toThrow()
  })

  it('keeps an entrance on the same clock across a layout change and a clip cut', () => {
    const cue = {
      start: 5.8,
      end: 7,
      text: 'Watch the brush.',
      animation: 'fade',
    } as const
    const timedText = normalizeTimedText([cue], 10)
    expect(timedText).toEqual([cue])
    const [first, second] = shotFraming({
      ...plan,
      timedText,
      frames: [{ at: 5.9, layout: 'framed' }],
    })
    expect(first.slice(-2).map((span) => span.entrance)).toEqual([
      { style: 'fade', elapsedFrames: 0 },
      { style: 'fade', elapsedFrames: 3 },
    ])
    expect(second[0].entrance).toEqual({ style: 'fade', elapsedFrames: 6 })
  })

  it('continues the same cutaway through layout and source changes', () => {
    expect(
      shotFraming({
        ...plan,
        frames: [{ at: 4.5, layout: 'framed' }],
        cutaway: { id: 'brush-detail', at: 3, from: 1, duration: 4 },
      }),
    ).toEqual([
      [
        { start: 0, end: 90, layout: 'full' },
        { start: 90, end: 135, layout: 'full', referenceFrame: 30 },
        { start: 135, end: 180, layout: 'framed', referenceFrame: 75 },
      ],
      [
        { start: 0, end: 30, layout: 'framed', referenceFrame: 120 },
        { start: 30, end: 120, layout: 'framed' },
      ],
    ])
  })
})
