import { getShopScope } from '@/lib/catalog/scope'
import { searchPublicShops } from '@/lib/catalog/shops'

// Shops by name, for the header search's "Shops" scope: at most five visible shops whose name
// holds the words, in the directory's order, with what a suggestion shows. It exists only while
// the marketplace is on, like the other shop routes, so with the switch off no shop name leaves.
export const dynamic = 'force-dynamic'

const SUGGESTIONS = 5
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    const scope = await getShopScope()
    if (!scope.marketplace) return Response.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })
    const q = new URL(req.url).searchParams.get('q')
    const rows = await searchPublicShops(scope, q, { take: SUGGESTIONS })
    const shops = rows.map(s => ({
      name: s.name, slug: s.slug, logo: s.logo, accent: s.accent,
      productCount: s.productCount, ratingAvg: s.ratingAvg, ratingCount: s.ratingCount,
      // Only a shop on holiday or closed for maintenance says so; every other suggestion is as it was.
      ...(s.closedReason === 'holiday' || s.closedReason === 'maintenance' ? { closedReason: s.closedReason, until: s.until } : {}),
    }))
    return Response.json({ shops }, { headers: NO_STORE })
  } catch {
    return Response.json({ error: 'Could not search the shops' }, { status: 500, headers: NO_STORE })
  }
}
