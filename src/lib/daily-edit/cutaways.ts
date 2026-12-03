import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { EDIT_FPS } from './framing'
import { hasStoredEditLibrary, readStoredCatalog } from './library-storage'
import type { EditCutaway } from './shared'

export const cutawayCatalogItem = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,80}$/),
  title: z.string().min(1).max(160),
  description: z.string().min(1).max(240),
  use: z.string().min(1).max(300),
  durationSeconds: z.number().positive().max(120),
  segments: z
    .array(
      z.object({
        start: z.number().min(0),
        end: z.number().positive(),
        shows: z.string().max(240),
      }),
    )
    .max(8),
})
const library = z
  .array(
    cutawayCatalogItem.extend({
      file: z.string().regex(/^[a-z0-9-]+\.mp4$/),
      enabled: z.boolean().default(true),
    }),
  )
  .max(50)

async function loadCutaways() {
  const manifest = process.env.SIGHTINGS_EDIT_CUTAWAY_LIBRARY
  if (!manifest && !hasStoredEditLibrary()) return []
  const entries = library.parse(
    manifest
      ? JSON.parse(await readFile(manifest, 'utf8'))
      : await readStoredCatalog('cutaways/clips.json'),
  )
  if (new Set(entries.map(({ id }) => id)).size !== entries.length)
    throw new Error('Cutaway IDs must be unique.')
  return entries
    .filter(({ enabled }) => enabled)
    .map((entry) => ({
      ...entry,
      path: manifest
        ? join(dirname(manifest), entry.file)
        : `cutaways/${entry.file}`,
    }))
}

export async function listCutaways() {
  return (await loadCutaways()).map((entry) => cutawayCatalogItem.parse(entry))
}

export async function resolveCutaway(
  input: EditCutaway,
  draftDuration: number,
) {
  const clip = (await loadCutaways()).find(({ id }) => id === input.id)
  if (!clip) throw new Error('Choose an available cutaway from the library.')
  const at = Math.round(input.at * EDIT_FPS)
  const from = Math.round(input.from * EDIT_FPS)
  const duration = Math.round(input.duration * EDIT_FPS)
  const draftFrames = Math.round(draftDuration * EDIT_FPS)
  if (
    at + duration > draftFrames ||
    duration >= draftFrames ||
    from + duration > Math.floor(clip.durationSeconds * EDIT_FPS)
  )
    throw new Error(
      'Keep the cutaway inside the source clip and leave room for the job footage.',
    )
  return {
    path: clip.path,
    cutaway: {
      id: input.id,
      at: at / EDIT_FPS,
      from: from / EDIT_FPS,
      duration: duration / EDIT_FPS,
    },
  }
}
