import { access, readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { musicStartSeconds } from './shared'
const manifestSchema = z
  .array(
    z.object({
      id: z.string().regex(/^[a-z0-9-]{1,40}$/),
      description: z.string().min(1).max(160),
      path: z.string().refine(isAbsolute),
      title: z.string().optional(),
      artist: z.string().optional(),
      previewPath: z.string().refine(isAbsolute).optional(),
      durationSeconds: z.number().positive().max(3600).optional(),
      cues: z
        .array(
          z.object({ at: musicStartSeconds, description: z.string().max(160) }),
        )
        .max(12)
        .optional(),
    }),
  )
  .max(16)
export type Track = z.infer<typeof manifestSchema>[number]

export async function loadMusicLibrary(): Promise<Track[]> {
  const manifest = process.env.SIGHTINGS_EDIT_MUSIC_LIBRARY
  if (!manifest) return []
  const tracks = manifestSchema.parse(
    JSON.parse(await readFile(manifest, 'utf8')),
  )
  if (new Set(tracks.map(({ id }) => id)).size !== tracks.length)
    throw new Error('Approved music IDs must be unique')
  await Promise.all(tracks.map(({ path }) => access(path)))
  return tracks
}
