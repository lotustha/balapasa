import Link from 'next/link'
import type { ReactNode } from 'react'
import { Star } from 'lucide-react'
import ShopMark, { type MarkShop } from '@/components/shop/ShopMark'
import { countText, ratingText, storeHref } from '@/lib/catalog/shop-face'
import type { MarkSize } from '@/lib/catalog/shop-look'

// A shop's sign: its mark, its name as a link to the store, an optional line of what the site
// measured (rating, followers) and an optional control on the right. Cart groups, packages, the
// search's shop strip and the followed list are headed with it. Marketplace only (market.css,
// .mk-sign); the mark is decorative here because the name is printed beside it.

export interface SignMeta {
  ratingAvg: number
  ratingCount: number
  /** Shown only when known: a cached page leaves it out. */
  followers?: number | null
}

export default function ShopSign({ shop, size, meta, action, linkBase, linked = true }: {
  shop: MarkShop
  size: MarkSize
  meta?: SignMeta
  action?: ReactNode
  /** Keeps the store link inside the admin preview. */
  linkBase?: string
  /** False where there is no store page to go to (the marketplace switch is off). */
  linked?: boolean
}) {
  const reviewed = !!meta && meta.ratingCount > 0
  return (
    <div className="mk-sign">
      <ShopMark shop={shop} size={size} decorative />
      <div className="mk-sign-text">
        {linked ? (
          <Link href={storeHref(linkBase, shop.slug)} prefetch={false} className="mk-sign-name">{shop.name}</Link>
        ) : (
          <span className="mk-sign-name">{shop.name}</span>
        )}
        {meta && (
          <span className="mk-sign-meta">
            <span>
              {reviewed && <Star size={14} aria-hidden="true" />}
              {ratingText(meta.ratingAvg, meta.ratingCount)}
            </span>
            {typeof meta.followers === 'number' && <span>{countText(meta.followers, 'follower')}</span>}
          </span>
        )}
      </div>
      {action}
    </div>
  )
}
