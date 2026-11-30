import 'server-only'
import sharp from 'sharp'
import { IMAGE_RULES, MAX_PIXELS, BUSY, TOO_LARGE, UNREADABLE, dimsRefusal, type ImageKind } from '@/lib/catalog/shop-image'

// Opens a seller's picture and writes the server's own WebP of it. What is stored is never the
// seller's bytes: the file is decoded or refused, rotated upright, cropped to its box and
// re-encoded with no metadata (no location, no camera data, nothing after the image data).
//
// The store, both sites, runs in one Node process. Decoding a large picture costs on the order of
// a hundred megabytes, so one job runs at a time and a second one is turned away at once (a
// waiting request would hold its body in memory), and sharp keeps no cache and one thread.

sharp.concurrency(1)
sharp.cache(false)

let running = false

export type ProcessedImage = { ok: true; bytes: Buffer } | { ok: false; error: string; busy?: true }

const tooManyPixels = (e: unknown) => /pixel limit|exceeds pixel/i.test(e instanceof Error ? e.message : String(e))

export async function processShopImage(buf: Buffer, kind: ImageKind): Promise<ProcessedImage> {
  if (running) return { ok: false, error: BUSY, busy: true }
  running = true
  try {
    const options = { failOn: 'error' as const, limitInputPixels: MAX_PIXELS }
    // The header only: no pixel is decoded until its size has been accepted.
    let meta: sharp.Metadata
    try {
      meta = await sharp(buf, options).metadata()
    } catch (e) {
      return { ok: false, error: tooManyPixels(e) ? TOO_LARGE : UNREADABLE }
    }
    // An orientation of 5 to 8 turns the picture a quarter: its upright size is the other way round.
    const turned = (meta.orientation ?? 1) >= 5
    const refusal = dimsRefusal(kind, turned ? meta.height : meta.width, turned ? meta.width : meta.height)
    if (refusal) return { ok: false, error: refusal }

    const box = IMAGE_RULES[kind]
    try {
      const bytes = await sharp(buf, options)
        .rotate()
        .resize(box.width, box.height, { fit: 'cover', position: 'centre' })
        .webp({ quality: 82 })
        .toBuffer()
      return { ok: true, bytes }
    } catch (e) {
      return { ok: false, error: tooManyPixels(e) ? TOO_LARGE : UNREADABLE }
    }
  } finally {
    running = false
  }
}
