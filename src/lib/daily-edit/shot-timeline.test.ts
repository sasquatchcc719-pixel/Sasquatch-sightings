import { describe, expect, it } from 'vitest'
import { framingBounds, normalizeTimedText } from './framing'
import type { EditPlan } from './shared'
import {
  cutPlaybackRanges,
  describeShotEdit,
  mapShotSpans,
  reviseShots,
  trimShotEdge,
} from './shot-timeline'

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
    expect(() => reviseShots(plan, [second, second])).toThrow('overlapping')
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

  it('ripples restored tail footage without shifting cues within the extended shot', () => {
    const edits = [
      { clip: 1, start: 4, end: 12 },
      { clip: 2, start: 20, end: 24 },
    ]
    const revised = reviseShots(
      {
        ...plan,
        timedText: [
          { start: 3, end: 5, text: 'On the first shot.' },
          ...plan.timedText!,
        ],
      },
      edits,
      [28],
    )
    expect(framingBounds(revised.shots)).toEqual({ cuts: [8], duration: 12 })
    expect(revised.timedText).toEqual([
      { start: 3, end: 5, text: 'On the first shot.' },
      { start: 9, end: 11, text: 'Look at the brush.' },
    ])
    expect(revised.frames).toEqual([
      { at: 4, layout: 'framed' },
      { at: 8, layout: 'caption' },
    ])
    expect(revised.dissolves).toEqual([4, 8])
    expect(revised.cutaway).toMatchObject({ at: 8, duration: 3 })
    expect(mapShotSpans(plan.shots, edits)[0]).toEqual({
      from: 0,
      to: 180,
      at: 0,
      start: 0,
      end: 240,
    })
  })

  it('uses the first shot’s framing for newly restored footage at its head', () => {
    const edits = [
      { clip: 1, start: 2, end: 10 },
      { clip: 2, start: 20, end: 24 },
    ]
    const revised = reviseShots(plan, edits, [28])
    expect(revised.layout).toBe('full')
    expect(revised.frames).toEqual([
      { at: 6, layout: 'framed' },
      { at: 8, layout: 'caption' },
    ])
    expect(mapShotSpans(plan.shots, edits)[0]).toEqual({
      from: 0,
      to: 180,
      at: 60,
      start: 0,
      end: 240,
    })
    expect(describeShotEdit(plan.shots, edits)).toMatchObject({
      summary: 'Extended 2.00s',
    })
  })

  it('moves either edge of a join and leaves every shot after it at its original time', () => {
    const shots = [
      { clip: 1, start: 4, end: 10, sourceDuration: 30 },
      { clip: 2, start: 20, end: 24, sourceDuration: 30 },
      { clip: 3, start: 5, end: 10, sourceDuration: 15 },
    ]
    const after = trimShotEdge(shots, shots, 0, 'end', 12, 'roll', false)
    expect(after).toEqual([
      { ...shots[0], end: 12 },
      { ...shots[1], start: 22 },
      shots[2],
    ])
    const bounds = after.map(({ start, end }) => ({ asset: 0, start, end }))
    expect(framingBounds(bounds)).toEqual({ cuts: [8, 10], duration: 15 })
    const reverse = trimShotEdge(shots, after, 1, 'start', 20, 'roll', false)
    expect(reverse).toEqual(shots)
    expect(trimShotEdge(shots, shots, 0, 'end', 30, 'roll', true)[0]?.end).toBe(
      13.5,
    )
    expect(() =>
      trimShotEdge(shots, shots, 0, 'start', 3, 'roll', false),
    ).toThrow('join')
  })

  it('splits a shot, skips the removed middle and auditions the new join', () => {
    const edits = [
      { clip: 1, start: 4, end: 6 },
      { clip: 1, start: 7, end: 10 },
      { clip: 2, start: 20, end: 24 },
    ]
    const revised = reviseShots(plan, edits)
    expect(framingBounds(revised.shots)).toEqual({ cuts: [2, 5], duration: 9 })
    expect(revised.timedText).toEqual([
      { start: 6, end: 8, text: 'Look at the brush.' },
    ])
    const change = describeShotEdit(plan.shots, edits)
    expect(change).toEqual({ at: 2, summary: 'Split footage · Cut 1.00s' })
    expect(
      cutPlaybackRanges(mapShotSpans(plan.shots, edits), change.at),
    ).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 5.5 },
    ])
  })

  it('allows removing a full shot and merges contiguous old ranges for playback', () => {
    const edits = [
      { clip: 1, start: 4, end: 7 },
      { clip: 1, start: 7, end: 10 },
    ]
    expect(reviseShots(plan, edits).clipEffects).toEqual([])
    expect(cutPlaybackRanges(mapShotSpans(plan.shots, edits), 3)).toEqual([
      { start: 0.5, end: 5.5 },
    ])
  })
})
