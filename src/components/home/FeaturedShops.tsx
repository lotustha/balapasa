import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import ShopTile from '@/components/shop/ShopTile'
import { getShopScope } from '@/lib/catalog/scope'
import { listPublicShops } from '@/lib/catalog/shops'
import { FEATURED_SHOPS_ROW, featuredShopsRow } from '@/lib/catalog/store-page'
import { sponsoredTurn } from '@/lib/vendor-orders/sponsored'
import { SLOTS, placeInRow } from '../../../scripts/catalog/sponsored.mjs'

// The home page's "Featured shops" row: the shops the admin featured first, then by standing
// and followers (the order of the public shop read; the standing is not printed), up to eight,
// in one row that scrolls sideways on a small screen. It exists only with the marketplace on
// and at least two shops to show.

/** The featured shops, or null when there is no row (also the Marketplace home page's tiles). */
export async function readShops() {
  try {
    const scope = await getShopScope()
    if (!scope.marketplace) return null
    let row: (Awaited<ReturnType<typeof listPublicShops>>[number] & { sponsored?: true })[] = await listPublicShops(scope, { take: FEATURED_SHOPS_ROW })
    // The HOME_SHOP booking whose turn it is takes tile 2; with none running the row is as before.
    const turn = await sponsoredTurn('HOME_SHOP', { now: new Date(), scope })
    if (turn.length) {
      const all = await listPublicShops(scope)
      const paid = turn.flatMap(t => all.filter(s => s.id === t.shopId)).map(s => ({ ...s, sponsored: true as const }))
      if (paid.length) row = placeInRow(row, paid, SLOTS.HOME_SHOP.positions, FEATURED_SHOPS_ROW) as typeof row
    }
    const shops = featuredShopsRow(scope.marketplace, row)
    return shops.length ? shops : null
  } catch { return null }
}

export default async function FeaturedShops() {
  const shops = await readShops()
  if (!shops) return null

  return (
    <section className="py-8 sm:py-10" aria-labelledby="featured-shops-heading" data-home-row="featured-shops">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div className="min-w-0">
            <h2 id="featured-shops-heading" className="font-heading font-bold text-xl sm:text-2xl text-slate-900">Featured shops</h2>
            <p className="mt-1 text-sm text-slate-600">Sellers on this store. Open a shop to see everything it sells.</p>
          </div>
          <Link href="/shops" prefetch={false}
            className="-mb-3 shrink-0 inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-primary hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            All shops <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        {/* One row. The padding keeps a tile's outline, shadow and focus ring inside the scroller. */}
        <ul className="-mx-1 flex gap-3 overflow-x-auto px-1 pt-1 pb-3 sm:gap-4 chip-scroller">
          {shops.map(shop => (
            <li key={shop.id} className="w-36 shrink-0 sm:w-40 lg:w-auto lg:min-w-32 lg:max-w-52 lg:flex-1 lg:shrink">
              <ShopTile shop={{
                name: shop.name, slug: shop.slug, logo: shop.logo, accent: shop.accent,
                productCount: shop.productCount, ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount,
                ...(shop.sponsored ? { sponsored: true as const } : {}),
              }} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
