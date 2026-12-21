'use client'

import Link from 'next/link'
import { Store } from 'lucide-react'
import { useTheme } from '@/components/theme/ThemeProvider'
import ShopMark from '@/components/shop/ShopMark'
import { storeHref } from '@/lib/catalog/shop-face'

// The shop under a card's price.
//
// Classic: a small store icon and the name on one line, cut with an ellipsis when long. It is
// text, not a link: the card around it is already one link. The height is fixed, and kept when
// there is no name, so the cards of a row stay aligned.
//
// Marketplace, given the shop itself (`shop`, which only the Marketplace card passes, outside its
// links): the shop's 18px mark (its logo when that is a file of this site, else its letters) and the name, a 44px-high link to the
// store. Given only a name (the hand-drawn tiles of the product page and the wishlist, which
// still sit inside a link until their own tasks) it stays the text below in both layouts.

interface LineShop { name: string; slug: string; logo: string | null; accent?: string | null }

export default function ShopLine({ name, className = '', shop, linkBase }: {
  name: string | null | undefined
  className?: string
  /** The shop, for the Marketplace link form. */
  shop?: LineShop
  linkBase?: string
}) {
  const market = useTheme().shell === 'marketplace'
  if (market && shop) {
    return (
      <Link href={storeHref(linkBase, shop.slug)} prefetch={false} className={`mk-shopline ${className}`.trim()} data-shop-line="">
        <span className="mk-sr">Sold by </span>
        <ShopMark shop={shop} size={18} decorative />
        <span className="mk-shopline-name">{shop.name}</span>
      </Link>
    )
  }
  return (
    <p className={`flex h-4 min-w-0 items-center gap-1 text-[11px] font-medium leading-4 text-slate-500 ${className}`} data-shop-line="">
      {name ? (
        <>
          <Store size={11} className="shrink-0 text-slate-400" aria-hidden="true" />
          <span className="sr-only">Sold by </span>
          <span className="min-w-0 truncate">{name}</span>
        </>
      ) : null}
    </p>
  )
}
