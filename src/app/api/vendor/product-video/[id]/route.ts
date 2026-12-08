import { requireVendor } from '@/lib/vendor/context'
import { notFound } from '@/lib/vendor/http'
import { blockedFor, recordAttempt } from '@/lib/rate-limit'
import { getProductVideo, removeProductVideo, setProductVideo, videoShopOf } from '@/lib/vendor/product-video'
import { cappedFormData, declaredTooBig, isRawVideo } from '@/lib/video/request'
import { oneAtATime } from '@/lib/video/receive.mjs'
import { resumePending } from '@/lib/video/store'
import { FFMPEG_MISSING, NOT_A_VIDEO, ONE_AT_A_TIME, VIDEO_FORM_TOO_BIG } from '@/lib/video/rules.mjs'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

const UPLOADS_PER_HOUR = 10
const TOO_MANY = 'Too many videos uploaded for this shop in the last hour. Try again later.'
const refuse = (error: string, status = 400) => Response.json({ error }, { status })

/** The shops with an upload arriving now: one at a time each. */
const g = globalThis as unknown as { __videoUploads?: ReturnType<typeof oneAtATime> }
const arriving = (g.__videoUploads ??= oneAtATime())

// The one video of a product of the seller's own shop. Owners and managers of that shop only;
// anybody else, and a product of another vendor, get the same "Not found".
//
// This path is left out of the middleware's matcher (as /api/admin/upload is): a request that
// passes through it is cut off at 10 MB. Every method therefore starts with requireVendor,
// which reads the session itself.

// GET: where the product's video stands: none, processing, failed, queued or ready (with its cover).
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  // A restart may have left an original waiting: asking about it takes the work up again.
  void resumePending()
  const found = await getProductVideo(gate.access, id)
  if (!found) return notFound()
  return Response.json({ ...found, ...(found.ffmpeg ? {} : { warning: FFMPEG_MISSING }) })
}

// POST: add the video, or replace the one that is there. The body is the video file itself
// (Content-Type: video/...), up to 200 MB: it is written to the disk as it arrives and cut off
// at the limit while it is read, whatever length the request states. (A multipart form with
// `file` is still read, while the whole form is under 12 MB.) The file must really be a video;
// it is converted in the background and the product shows no video until that is done.
// One upload at a time per shop, and ten an hour.
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  // Before the body is read: whose product it is, and how many uploads its shop has made.
  const shopId = await videoShopOf(gate.access, id)
  if (!shopId) return notFound()
  const tooBig = declaredTooBig(req)
  if (tooBig) return tooBig
  const key = `product-video:${shopId}`
  const wait = blockedFor(key, UPLOADS_PER_HOUR)
  if (wait) return Response.json({ error: TOO_MANY }, { status: 429, headers: { 'Retry-After': String(wait) } })
  // Taken and counted in one step, with nothing awaited in between: requests that arrive
  // together cannot all pass the count, and a shop never has two bodies arriving at once.
  if (!arriving.enter(shopId)) return Response.json({ error: ONE_AT_A_TIME }, { status: 429, headers: { 'Retry-After': '30' } })
  recordAttempt(key, 3_600_000)
  try {
    let stream = req.body as ReadableStream<Uint8Array> | null
    if (!isRawVideo(req)) {
      const form = await cappedFormData(req)
      if (form === 'too-big' || form === 'too-big-video') return refuse(VIDEO_FORM_TOO_BIG, 413)
      const file = form?.get('file')
      stream = file && typeof file !== 'string' ? file.stream() as ReadableStream<Uint8Array> : null
    }
    if (!stream) return refuse(NOT_A_VIDEO)
    const done = await setProductVideo(gate.access, id, stream, gate.user.sub)
    if (!done) return notFound()
    if (!done.ok) return refuse(done.error, done.status)
    return Response.json({ video: done.video, ffmpeg: done.ffmpeg, ...(done.ffmpeg ? {} : { warning: FFMPEG_MISSING }) })
  } finally {
    arriving.leave(shopId)
  }
}

// DELETE: take the video off the product, also one that is only queued or failed; its files
// are removed when no product uses them.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const done = await removeProductVideo(gate.access, id)
  return done ? Response.json(done) : notFound()
}
