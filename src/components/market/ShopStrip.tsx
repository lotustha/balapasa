import ShopSign from '@/components/shop/ShopSign'
import FollowButton from '@/components/shop/FollowButton'
import { Btn } from '@/components/market/ui'
import { storeHref } from '@/lib/catalog/shop-face'
import type { PublicShopPage } from '@/lib/catalog/shops'

// The search's shop strip (Marketplace layout, a search with the switch on): up to three shops
// whose name holds the words, each a sign with Follow and "Visit store". Above the product grid,
// and above the empty state when no product matched.

export default function ShopStrip({ shops, words, exact, linkBase }: {
  shops: PublicShopPage[]
  words: string
  /** False when the read stopped at its limit: there may be more, so no number is printed. */
  exact: boolean
  linkBase?: string
}) {
  const heading = exact
    ? `${shops.length} ${shops.length === 1 ? 'shop matches' : 'shops match'} “${words}”`
    : `Shops that match “${words}”`
  return (
    <section className="mk-strip" aria-labelledby="shop-strip-h">
      <h2 id="shop-strip-h" className="mk-strip-h">{heading}</h2>
      <ul className="mk-strip-list">
        {shops.map(shop => (
          <li key={shop.id} className="mk-strip-shop">
            <ShopSign shop={shop} size={44} linkBase={linkBase}
              meta={{ ratingAvg: shop.ratingAvg, ratingCount: shop.ratingCount }} />
            <div className="mk-strip-act">
              {!linkBase && <FollowButton slug={shop.slug} shopName={shop.name} size="sm" />}
              <Btn href={storeHref(linkBase, shop.slug)} variant="secondary">
                Visit store<span className="mk-sr"> {shop.name}</span>
              </Btn>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
