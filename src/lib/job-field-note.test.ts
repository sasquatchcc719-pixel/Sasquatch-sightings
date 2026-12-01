import { describe, expect, it } from 'vitest'
import { appendFieldNote, fieldNoteAudioExtension, MAX_FIELD_NOTE_LENGTH } from './job-field-note'

describe('job field notes', () => {
  it('recognizes Safari MP4 and browser WebM audio', () => {
    expect(fieldNoteAudioExtension('audio/mp4;codecs=mp4a.40.2')).toBe('m4a')
    expect(fieldNoteAudioExtension('audio/webm;codecs=opus')).toBe('webm')
    expect(fieldNoteAudioExtension('video/mp4')).toBe('mp4')
    expect(fieldNoteAudioExtension('text/html')).toBeNull()
    expect(fieldNoteAudioExtension('__proto__')).toBeNull()
  })

  it('appends a transcript without losing existing typed notes', () => {
    expect(appendFieldNote('Cleaned five rooms.', '  Two passes on the stairs.  ')).toBe('Cleaned five rooms.\nTwo passes on the stairs.')
    expect(appendFieldNote('Keep original', '  ')).toBe('Keep original')
  })

  it('rejects an overlong note without truncating it', () => {
    expect(() => appendFieldNote('a'.repeat(MAX_FIELD_NOTE_LENGTH), 'more')).toThrow('too long')
  })
})
