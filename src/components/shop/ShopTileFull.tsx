'use client'

import Link from 'next/link'
import { useState } from 'react'
import { PauseCircle, Star } from 'lucide-react'
import { NOT_TAKING_TITLE, countText, ratingText, storeHref } from '@/lib/catalog/shop-face'
import ShopMark from '@/components/shop/ShopMark'
import Awning from '@/components/shop/Awning'
import FollowButton from '@/components/shop/FollowButton'
import { Chip } from '@/components/market/ui'
import type { FullTile, TileShop } from '@/components/shop/ShopTile'

// The full shop tile (the Marketplace shops list): the awning, the 56px mark, the name, the
// rating, the products and followers, the "Featured" and closed chips, and Follow, which keeps
// the count beside it true. ShopTile loads it with next/dynamic, so Classic visitors never
// download it.

export default function ShopTileFull({ shop, full, linkBase }: { shop: TileShop; full: FullTile; linkBase?: string }) {
  const [followers, setFollowers] = useState(full.followers)
  const reviewed = shop.ratingCount > 0
  return (
    <article className="mk-st mk-st-full">
      <Awning accent={shop.accent} slug={shop.slug} />
      <Link href={storeHref(linkBase, shop.slug)} prefetch={false} className="mk-st-main">
        <ShopMark shop={{ name: shop.name, slug: shop.slug, logo: shop.logo, accent: shop.accent }} size={56} ring decorative />
        <span className="mk-st-name">{shop.name}</span>
        <span className="mk-st-meta">
          {reviewed && <Star size={14} aria-hidden="true" />}
          {ratingText(shop.ratingAvg, shop.ratingCount)}
        </span>
        <span className="mk-st-meta mk-st-meta-wrap">
          <span>{countText(shop.productCount, 'product')}</span>
          <span>{countText(followers, 'follower')}</span>
        </span>
      </Link>
      <div className="mk-st-foot">
        {(full.featured || full.closed) && (
          <div className="mk-st-tags">
            {full.featured && <Chip tone="ok" icon={Star}>Featured</Chip>}
            {full.closed && <Chip tone="warn" icon={PauseCircle}>{full.closedTag ?? NOT_TAKING_TITLE}</Chip>}
          </div>
        )}
        {!linkBase && <FollowButton slug={shop.slug} shopName={shop.name} block onChange={s => setFollowers(s.followers)} />}
      </div>
    </article>
  )
}
