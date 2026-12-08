import { requireVendor } from '@/lib/vendor/context'
import { notFound } from '@/lib/vendor/http'
import { blockedFor, recordAttempt } from '@/lib/rate-limit'
import { getProductVideo, removeProductVideo, setProductVideo, videoShopOf } from '@/lib/vendor/product-video'
import { FFMPEG_MISSING, NOT_A_VIDEO, TOO_BIG, UPLOAD_MAX_BYTES } from '@/lib/video/rules.mjs'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

const UPLOADS_PER_HOUR = 10
const TOO_MANY = 'Too many videos uploaded for this shop in the last hour. Try again later.'
const refuse = (error: string, status = 400) => Response.json({ error }, { status })

// The one video of a product of the seller's own shop. Owners and managers of that shop only;
// anybody else, and a product of another vendor, get the same "Not found".
//
// This path is left out of the middleware's matcher (as /api/admin/upload is): a request that
// passes through it is cut off at 10 MB. Every method therefore starts with requireVendor,
// which reads the session itself.

// GET: where the product's video stands: none, processing, failed or ready (with its cover).
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const found = await getProductVideo(gate.access, id)
  if (!found) return notFound()
  return Response.json({ ...found, ...(found.ffmpeg ? {} : { warning: FFMPEG_MISSING }) })
}

// POST multipart, one field `file`: add the video, or replace the one that is there. The same
// limit as the admin's uploader (200 MB). The file must really be a video; it is converted in
// the background and the product shows no video until that is done.
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  // Before the body is read: whose product it is, and how many uploads its shop has made.
  const shopId = await videoShopOf(gate.access, id)
  if (!shopId) return notFound()
  const declared = Number(req.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > UPLOAD_MAX_BYTES + 1024 * 1024) return refuse(TOO_BIG)
  const key = `product-video:${shopId}`
  const wait = blockedFor(key, UPLOADS_PER_HOUR)
  if (wait) return Response.json({ error: TOO_MANY }, { status: 429, headers: { 'Retry-After': String(wait) } })
  recordAttempt(key, 3_600_000)

  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!file || typeof file === 'string') return refuse(NOT_A_VIDEO)
  const done = await setProductVideo(gate.access, id, file, gate.user.sub)
  if (!done) return notFound()
  if (!done.ok) return refuse(done.error, done.status)
  return Response.json({ video: done.video, ffmpeg: done.ffmpeg, ...(done.ffmpeg ? {} : { warning: FFMPEG_MISSING }) })
}

// DELETE: take the video off the product; its files are removed when no product uses them.
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const done = await removeProductVideo(gate.access, id)
  return done ? Response.json(done) : notFound()
}
