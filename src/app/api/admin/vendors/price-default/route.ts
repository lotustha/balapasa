import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { saveSellerDefault, sellerDefaultView } from '@/lib/vendor/product-price'

export const dynamic = 'force-dynamic'

// The rule a seller's new shop starts on, against its Daraz prices. Admins only.
// GET → { percent, words, shops: [...] }: the starting rule, and every seller shop's own rule in words.
// POST { percent } saves it (negative is below Daraz, 0 is the same as Daraz, from -50 to 100). It is read
// when a shop is created and at no other time: saving it changes no existing shop and no price.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  return Response.json(await sellerDefaultView())
}

export async function POST(req: Request) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const saved = await saveSellerDefault((await body(req)).percent)
  if ('error' in saved) return Response.json({ error: saved.error }, { status: saved.status ?? 400 })
  return Response.json(await sellerDefaultView())
}
