import { requireVendor } from '@/lib/vendor/context'
import { listProductVideos } from '@/lib/vendor/product-video'

export const dynamic = 'force-dynamic'

// GET ?ids=a,b,c: where the videos of these products stand, in one answer:
//   { videos: { <product id>: { state, url, poster } } }
// The product list asks this for all the rows that are being converted together, instead of
// once per row. A product that is not the caller's to change is left out of the answer.
export async function GET(req: Request) {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const ids = (new URL(req.url).searchParams.get('ids') ?? '').split(',').map(s => s.trim()).filter(s => /^[A-Za-z0-9_-]{1,40}$/.test(s))
  return Response.json({ videos: await listProductVideos(gate.access, [...new Set(ids)]) })
}
