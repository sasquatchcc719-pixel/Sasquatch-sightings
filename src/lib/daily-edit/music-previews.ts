import { loadMusicLibrary } from './music'

export async function loadMusicPreviews() {
  const tracks = await loadMusicLibrary()
  return tracks
    .filter(({ active }) => active)
    .map(({ id, title, artist, description, durationSeconds, months }) => ({
      id,
      title: title || id,
      artist,
      description,
      durationSeconds,
      months,
    }))
}

export type MusicPreview = Awaited<ReturnType<typeof loadMusicPreviews>>[number]
