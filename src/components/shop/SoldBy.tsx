'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ChevronRight, RotateCcw, Star, Truck } from 'lucide-react'
import FollowButton, { type FollowState } from '@/components/shop/FollowButton'
import ShopMark from '@/components/shop/ShopMark'
import {
  countText, joinedText, ratingText, readShopLive, storeHref, type ShopLive, type SoldByShop,
} from '@/lib/catalog/shop-face'
import { shopAccentHex } from '@/lib/catalog/shop-look'

// The "Sold by" box under a product's buy buttons. The shop's standing facts arrive with the
// cached page; whether it is taking orders, how many follow it and whether this viewer does
// are read once from the shop's state route, in the browser, and handed to the page.

interface Props {
  shop: SoldByShop
  /** Keeps the store link inside the admin preview. */
  linkBase?: string
  /** False while the closed notice above carries the page's follow button. */
  showFollow: boolean
  /** The state route's answer; null when it gave none (the page then shows what it was built with). */
  onLive: (live: ShopLive | null) => void
  /** A follow or unfollow made by the page's other follow button. */
  follow?: FollowState | null
  onFollowChange?: (state: FollowState) => void
  /** The Marketplace form (the Marketplace product page passes it). */
  market?: boolean
}

export default function SoldBy({ shop, linkBase, showFollow, onLive, follow, onFollowChange, market = false }: Props) {
  const onLiveRef = useRef(onLive)
  useEffect(() => { onLiveRef.current = onLive }, [onLive])

  // Who answers for the items and where the shop delivers: only for a shop that sells on the
  // website while checkout is live, as the state route says (piece 4).
  const [sells, setSells] = useState<ShopLive['sells']>(undefined)

  // One read per page view. A failure leaves the page as it was built.
  useEffect(() => {
    let active = true
    fetch(`/api/shops/${encodeURIComponent(shop.slug)}/state`, { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active) return
        const live = readShopLive(data)
        setSells(live?.sells)
        onLiveRef.current(live)
      })
      .catch(() => { if (active) onLiveRef.current(null) })
    return () => { active = false }
  }, [shop.slug])

  const store = storeHref(linkBase, shop.slug)
  const joined = joinedText(shop.joined)
  const reviewed = shop.ratingCount > 0

  // The Marketplace form: "Sold by", the 56px mark ringed in the shop's colour beside the name and
  // its rating, a line with what the site measured and when it joined, then Follow (in the shop's
  // colour) and "Visit store" side by side.
  if (market) {
    return (
      <section aria-labelledby={`mk-sold-${shop.slug}`} data-sold-by={shop.slug} className="mk-sold"
        style={{ '--shop': shopAccentHex(shop.accent, shop.slug) } as CSSProperties}>
        <div className="mk-sold-in">
          <h2 id={`mk-sold-${shop.slug}`} className="mk-sold-k">Sold by<span className="mk-sr"> {shop.name}</span></h2>
          <div className="mk-sign">
            <span className="mk-sold-mark"><ShopMark shop={shop} size={56} decorative /></span>
            <div className="mk-sign-text">
              <Link href={store} prefetch={false} className="mk-sign-name">{shop.name}</Link>
              <span className="mk-sign-meta">
                <span>{reviewed && <Star size={14} aria-hidden="true" />}{ratingText(shop.ratingAvg, shop.ratingCount)}</span>
              </span>
            </div>
          </div>
          <ul className="mk-sold-meta">
            <li>{countText(shop.productCount, 'product')}</li>
            {follow && <li>{countText(follow.followers, 'follower')}</li>}
            {joined && <li>{joined}</li>}
          </ul>
          {sells && <SellsLines sells={sells} market />}
          <div className={showFollow ? 'mk-sold-act' : 'mk-sold-act mk-sold-one'}>
            {showFollow && (follow ? (
              <FollowButton slug={shop.slug} shopName={shop.name} initial={follow} onChange={onFollowChange} block />
            ) : (
              // Holds the button's place while the shop's state is read, so nothing moves.
              <span className="mk-sold-hold" aria-hidden="true" />
            ))}
            <Link href={store} prefetch={false} className="mk-btn mk-btn-sec">Visit store</Link>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section aria-label={`Sold by ${shop.name}`} data-sold-by={shop.slug}
      className="glass-panel p-5">
      <p className="text-xs font-semibold text-slate-500">Sold by</p>
      <div className="mt-2 flex items-start gap-3">
        {/* The shop's logo, or its initials when it has none or the picture does not load. */}
        <ShopMark shop={shop} size={56} decorative classic="sold-by" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <Link href={store} className="min-w-0 font-heading text-base font-bold leading-snug text-slate-900 break-words transition-colors duration-200 hover:text-primary">
              {shop.name}
            </Link>
            {showFollow && follow && (
              <FollowButton slug={shop.slug} shopName={shop.name} initial={follow} onChange={onFollowChange} size="sm" align="end" className="shrink-0" />
            )}
          </div>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            <li className="flex items-center gap-1">
              {reviewed && <Star size={12} className="fill-gold-bright text-gold-bright" aria-hidden="true" />}
              <span className={reviewed ? 'font-semibold text-slate-700' : ''}>{ratingText(shop.ratingAvg, shop.ratingCount)}</span>
            </li>
            {/* The follower count is the viewer's hour, not the cached page's: shown once read. */}
            {follow && <li>{countText(follow.followers, 'follower')}</li>}
            <li>{countText(shop.productCount, 'product')}</li>
            {joined && <li>{joined}</li>}
          </ul>
          {sells && <SellsLines sells={sells} />}
          <Link href={store} className="mt-2.5 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-primary transition-colors duration-200 hover:text-primary-dark sm:min-h-0">
            Visit store <ChevronRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  )
}

/** The returns sentence and where the shop delivers, plain text in the site's voice. */
function SellsLines({ sells, market = false }: { sells: NonNullable<ShopLive['sells']>; market?: boolean }) {
  return (
    <ul className={market ? 'mt-3 space-y-1.5 text-[13px] leading-snug text-[color:var(--mk-muted)]' : 'mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-600'}>
      {sells.deliversLine && (
        <li className="flex items-start gap-1.5">
          <Truck size={market ? 15 : 13} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{sells.deliversLine}</span>
        </li>
      )}
      <li className="flex items-start gap-1.5">
        <RotateCcw size={market ? 15 : 13} className="shrink-0 mt-0.5" aria-hidden="true" />
        <span>{sells.returnsLine}</span>
      </li>
    </ul>
  )
}
