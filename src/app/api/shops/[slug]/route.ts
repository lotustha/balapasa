import { getShopScope } from '@/lib/catalog/scope'
import { getPublicShop } from '@/lib/catalog/shops'
import { shopTaking } from '@/lib/catalog/shop-state'
import { shopAccentHex } from '@/lib/catalog/shop-look'
import { appShopJson } from '@/lib/catalog/app-shop'

// One shop's public face, for the customer app's shop screen. Like the other shop routes it
// exists only while the marketplace is on. Followers and "do I follow" come from [slug]/state;
// the products from GET /api/products?shop=<slug>.
export const dynamic = 'force-dynamic'

const NOT_FOUND = () => Response.json({ error: 'Shop not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params
  try {
    const scope = await getShopScope()
    if (!scope.marketplace) return NOT_FOUND()
    const row = await getPublicShop(slug, scope)
    const taking = row ? shopTaking(scope, row.id) : null
    if (!row || !taking) return NOT_FOUND()
    const shop = appShopJson(
      { ...row, closedReason: taking.takingOrders ? null : (taking.reason ?? 'not-open'), until: taking.until ?? null },
      shopAccentHex(row.accent, row.slug),
    )
    return Response.json({ shop }, { headers: { 'Cache-Control': 'public, max-age=60' } })
  } catch {
    return Response.json({ error: 'Could not read the shop' }, { status: 500 })
  }
}
