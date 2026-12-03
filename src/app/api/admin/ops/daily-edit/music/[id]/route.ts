import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { type NextRequest } from 'next/server'
import { requireAnyRole } from '@/lib/auth'
import { loadMusicLibrary } from '@/lib/daily-edit/music'
import { editLibraryStorage } from '@/lib/daily-edit/library-storage'
import { DAILY_EDIT_ROLES } from '@/lib/daily-edit/shared'

const privateHeaders = { 'Cache-Control': 'private, no-store' }

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireAnyRole([...DAILY_EDIT_ROLES])
  } catch {
    return new Response(null, { status: 403, headers: privateHeaders })
  }
  const { id } = await params
  try {
    const track = (await loadMusicLibrary()).find((entry) => entry.id === id)
    const path = request.nextUrl.searchParams.has('trim')
      ? track?.path
      : track?.previewPath
    if (!path)
      return new Response(null, { status: 404, headers: privateHeaders })
    if (!isAbsolute(path)) {
      const { data, error } = await editLibraryStorage().createSignedUrl(
        path,
        900,
      )
      if (error) throw error
      return new Response(null, {
        status: 307,
        headers: {
          ...privateHeaders,
          Location: data.signedUrl,
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    const extension = extname(path).toLowerCase()
    const type = extension === '.mp3' ? 'audio/mpeg' : 'audio/mp4'
    const { size } = await stat(path)
    if (!size || size > 16_000_000 || !['.mp3', '.m4a'].includes(extension))
      return new Response(null, { status: 404, headers: privateHeaders })

    const headers = {
      ...privateHeaders,
      'Accept-Ranges': 'bytes',
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
    }
    const range = request.headers.get('range')
    const bytes = range?.match(/^bytes=(\d*)-(\d*)$/)
    const start = bytes?.[1]
      ? Number(bytes[1])
      : bytes?.[2]
        ? Math.max(0, size - Number(bytes[2]))
        : 0
    const end =
      bytes?.[1] && bytes[2] ? Math.min(size - 1, Number(bytes[2])) : size - 1
    if (range && (!bytes || (!bytes[1] && !bytes[2]) || start > end))
      return new Response(null, {
        status: 416,
        headers: { ...headers, 'Content-Range': `bytes */${size}` },
      })
    const file = await readFile(path)
    return new Response(new Uint8Array(file.subarray(start, end + 1)), {
      status: range ? 206 : 200,
      headers: {
        ...headers,
        'Content-Length': String(end - start + 1),
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      },
    })
  } catch {
    return new Response(null, { status: 404, headers: privateHeaders })
  }
}
