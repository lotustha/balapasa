import { createReadStream } from 'fs'
import { readFile, stat } from 'fs/promises'
import { join, normalize, sep } from 'path'
import { Readable } from 'stream'
import { rangeAnswer, servableUpload } from '@/lib/video/rules.mjs'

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

  // Never a hidden file or one still being written (a copy on its way into this folder).
  if (!servableUpload(path) || !requested.startsWith(root + sep)) {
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
      // The type above is the last word: a browser never guesses another one from the bytes.
      'X-Content-Type-Options': 'nosniff',
    }

    // A picture is small: sent whole from memory, as before.
    if (!type.startsWith('video/')) {
      const buf = await readFile(requested)
      return new Response(buf, { headers: { ...headers, 'Content-Length': String(info.size) } })
    }

    // A video is never read into memory, and a player may ask for a part of it: Safari plays
    // nothing without byte ranges, and seeking needs them everywhere.
    const answer = rangeAnswer(req.headers.get('range'), info.size)
    if (answer.status === 416) {
      return new Response(null, { status: 416, headers: { ...answer.headers, 'X-Content-Type-Options': 'nosniff' } })
    }
    return new Response(stream(requested, answer.range ?? undefined), { status: answer.status, headers: { ...headers, ...answer.headers } })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}
