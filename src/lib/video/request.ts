import 'server-only'
import { byteCap } from './receive.mjs'
import { SMALL_FORM_MAX_BYTES, TOO_BIG, UPLOAD_MAX_BYTES } from './rules.mjs'

// How an upload request is read without ever holding a large body in memory. A video is sent as
// the request body itself (Content-Type: video/..., the file's bytes and nothing else) and goes
// to the disk as it arrives (store.ts, acceptStream). A multipart form is still accepted, for
// pictures and for small videos from an older page, but it is cut off at SMALL_FORM_MAX_BYTES
// while it is read: `req.formData()` on its own would collect whatever is sent.

/** Whether the request body is a video file itself, not a form. */
export function isRawVideo(req: Request): boolean {
  const type = (req.headers.get('content-type') ?? '').toLowerCase()
  return type.startsWith('video/') || type.startsWith('application/octet-stream')
}

/** The refusal for a request that states a length over the upload limit, before a byte is read. */
export function declaredTooBig(req: Request): Response | null {
  const declared = Number(req.headers.get('content-length'))
  return Number.isFinite(declared) && declared > UPLOAD_MAX_BYTES + 1024 * 1024
    ? Response.json({ error: TOO_BIG }, { status: 413 })
    : null
}

/** A multipart form, read with a hard limit on its size. 'too-big' past the limit, null when it cannot be read. */
export async function cappedFormData(req: Request, maxBytes = SMALL_FORM_MAX_BYTES): Promise<FormData | 'too-big' | null> {
  if (!req.body) return null
  let exceeded = false
  try {
    const capped = req.body.pipeThrough(byteCap(maxBytes, () => { exceeded = true }) as TransformStream<Uint8Array, Uint8Array>)
    return await new Response(capped, { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData()
  } catch {
    return exceeded ? 'too-big' : null
  }
}
