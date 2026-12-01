'use client'

import { useState } from 'react'
import FollowButton from '@/components/shop/FollowButton'
import { ShopMark, ShopRating, useShopSurface, type TileShop } from '@/components/shop/ShopTile'
import { countText, joinedText } from '@/lib/catalog/shop-face'

// The head of a shop's store page: who the shop is, how it is rated, how much it sells, who
// follows it and since when customers could see it. The follow button reads the viewer's own
// state in the browser; the count beside it moves with a follow made here.

export interface HeaderShop extends TileShop {
  /** The first day customers could see the shop, as ISO text; null when never stamped. */
  joined: string | null
}

export default function ShopHeader({ shop, followers, preview = false }: {
  shop: HeaderShop
  /** How many follow the shop, as the page read it. */
  followers: number
  /** The admin's preview: nothing can be followed from there. */
  preview?: boolean
}) {
  const surface = useShopSurface()
  const [count, setCount] = useState(followers)
  const joined = joinedText(shop.joined)
  const boxed = surface.variant !== 'minimal'

  return (
    <header data-shop-header={shop.slug}
      className={`${boxed ? 'p-4 sm:p-6' : 'pb-5 border-b border-slate-200'} ${surface.className}`} style={surface.style}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 flex-1 items-center gap-3.5 sm:gap-5">
          <ShopMark name={shop.name} logo={shop.logo} size="lg" slug={shop.slug} accent={shop.accent} />
          <div className="min-w-0 flex-1">
            <h1 className="font-heading text-xl font-extrabold leading-tight text-slate-900 break-words sm:text-3xl">{shop.name}</h1>
            <p className="mt-1.5 text-sm">
              <ShopRating avg={shop.ratingAvg} count={shop.ratingCount} />
            </p>
          </div>
        </div>
        {!preview && (
          <FollowButton
            slug={shop.slug}
            shopName={shop.name}
            onChange={s => setCount(s.followers)}
            className="shrink-0 sm:items-end"
          />
        )}
      </div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
        <li>{countText(shop.productCount, 'product')}</li>
        <li>{countText(count, 'follower')}</li>
        {joined && <li>{joined}</li>}
      </ul>
    </header>
  )
}
