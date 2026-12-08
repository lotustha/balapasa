import 'server-only'
import { byteCap } from './receive.mjs'
import { SMALL_FORM_MAX_BYTES, TOO_BIG, UPLOAD_MAX_BYTES, formHoldsVideo } from './rules.mjs'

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

/**
 * A multipart form, read with a hard limit on its size. Past the limit: 'too-big', or
 * 'too-big-video' when the start of the form shows a video file in it (a page loaded before
 * videos were sent on their own). null when it cannot be read.
 */
export async function cappedFormData(req: Request, maxBytes = SMALL_FORM_MAX_BYTES): Promise<FormData | 'too-big' | 'too-big-video' | null> {
  if (!req.body) return null
  let exceeded = false
  // The first few KB as text: enough for the headers of the form's parts, never the file.
  let head = ''
  const decoder = new TextDecoder('latin1')
  const peek = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (head.length < 8192) head += decoder.decode(chunk.subarray(0, 8192 - head.length))
      controller.enqueue(chunk)
    },
  })
  try {
    const capped = req.body.pipeThrough(peek).pipeThrough(byteCap(maxBytes, () => { exceeded = true }) as TransformStream<Uint8Array, Uint8Array>)
    return await new Response(capped, { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData()
  } catch {
    return exceeded ? (formHoldsVideo(head) ? 'too-big-video' : 'too-big') : null
  }
}
