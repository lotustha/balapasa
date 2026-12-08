import { createReadStream } from 'fs'
import { readFile, stat } from 'fs/promises'
import { join, normalize, sep } from 'path'
import { Readable } from 'stream'
import { parseRange } from '@/lib/video/rules.mjs'

const TYPES: Record<string, string> = {
  jpg:  'image/jpeg',
  jpeg: 'image/jpeg',
  png:  'image/png',
  webp: 'image/webp',
  gif:  'image/gif',
  svg:  'image/svg+xml',
  mp4:  'video/mp4',
  webm: 'video/webm',
  mov:  'video/quicktime',
}

const stream = (file: string, range?: { start: number; end: number }) =>
  Readable.toWeb(createReadStream(file, range)) as unknown as ReadableStream

export async function GET(
  req: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params
  const root = join(process.cwd(), 'uploads')
  const requested = normalize(join(root, ...path))

  if (!requested.startsWith(root + sep)) {
    return new Response('Not found', { status: 404 })
  }

  try {
    const info = await stat(requested)
    if (!info.isFile()) return new Response('Not found', { status: 404 })

    const ext  = requested.split('.').pop()?.toLowerCase() ?? ''
    const type = TYPES[ext] ?? 'application/octet-stream'
    const headers: Record<string, string> = {
      'Content-Type':  type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    }

    // A picture is small: sent whole from memory, as before.
    if (!type.startsWith('video/')) {
      const buf = await readFile(requested)
      return new Response(buf, { headers: { ...headers, 'Content-Length': String(info.size) } })
    }

    // A video is never read into memory, and a player may ask for a part of it: Safari plays
    // nothing without byte ranges, and seeking needs them everywhere.
    headers['Accept-Ranges'] = 'bytes'
    const range = parseRange(req.headers.get('range'), info.size)
    if (range === 'unsatisfiable') {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
    }
    if (range) {
      return new Response(stream(requested, range), {
        status: 206,
        headers: {
          ...headers,
          'Content-Range':  `bytes ${range.start}-${range.end}/${info.size}`,
          'Content-Length': String(range.end - range.start + 1),
        },
      })
    }
    return new Response(stream(requested), { headers: { ...headers, 'Content-Length': String(info.size) } })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}
