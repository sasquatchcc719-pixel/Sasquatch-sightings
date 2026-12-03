import { writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { createAdminClient } from '@/supabase/server'

export const dailyEditLibraryBucket = 'daily-edit-library'

export function hasStoredEditLibrary() {
  return process.env.SIGHTINGS_EDIT_STORED_LIBRARY === 'true'
}

export function editLibraryStorage() {
  return createAdminClient().storage.from(dailyEditLibraryBucket)
}

async function readStoredFile(path: string) {
  const { data, error } = await editLibraryStorage().download(path)
  if (error) throw error
  return data
}

export async function readStoredCatalog(path: string): Promise<unknown> {
  return JSON.parse(await (await readStoredFile(path)).text())
}

export async function stageLibraryAsset(path: string, destination: string) {
  if (isAbsolute(path)) return path
  const file = await readStoredFile(path)
  await writeFile(destination, new Uint8Array(await file.arrayBuffer()), {
    mode: 0o600,
  })
  return destination
}
