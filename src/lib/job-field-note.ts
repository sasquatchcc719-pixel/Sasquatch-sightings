export const MAX_FIELD_NOTE_LENGTH = 8000
export const MAX_FIELD_NOTE_AUDIO_BYTES = 3 * 1024 * 1024

export type SavedJobFieldNote = {
  note: string
  updated_at: string
}

const audioExtensions: Record<string, string> = {
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
}

export function fieldNoteAudioExtension(mimeType: string): string | null {
  const normalized = mimeType.split(';')[0].trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(audioExtensions, normalized)
    ? audioExtensions[normalized]
    : null
}

export function appendFieldNote(note: string, transcript: string): string {
  const addition = transcript.trim()
  if (!addition) return note
  const combined = note.trim() ? note.trimEnd() + '\n' + addition : addition
  if (combined.length > MAX_FIELD_NOTE_LENGTH) {
    throw new Error('The field note is too long. Shorten it and try again.')
  }
  return combined
}
