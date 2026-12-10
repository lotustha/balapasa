import { getShopScope } from '@/lib/catalog/scope'
import { listPublicShops, searchPublicShops } from '@/lib/catalog/shops'
import { shopAccentHex } from '@/lib/catalog/shop-look'
import { appShopJson } from '@/lib/catalog/app-shop'

// Shops by name, for the header search's "Shops" scope: at most five visible shops whose name
// holds the words, in the directory's order, with what a suggestion shows. It exists only while
// the marketplace is on, like the other shop routes, so with the switch off no shop name leaves.
export const dynamic = 'force-dynamic'

const SUGGESTIONS = 5
/** ?list=1: the whole directory for the app's Shops screen, featured first. */
const DIRECTORY = 200
const NO_STORE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  try {
    const scope = await getShopScope()
    if (!scope.marketplace) return Response.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })
    const params = new URL(req.url).searchParams
    if (params.get('list') === '1') {
      const rows = await listPublicShops(scope, { take: DIRECTORY })
      return Response.json({ shops: rows.map(s => appShopJson(s, shopAccentHex(s.accent, s.slug))) }, { headers: NO_STORE })
    }
    const q = params.get('q')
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
