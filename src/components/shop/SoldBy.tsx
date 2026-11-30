'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Star } from 'lucide-react'
import FollowButton, { type FollowState } from '@/components/shop/FollowButton'
import {
  countText, joinedText, ratingText, readShopLive, storeHref, type ShopLive, type SoldByShop,
} from '@/lib/catalog/shop-face'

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
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2)).toUpperCase()
}

/** The shop's logo, or its initials when it has none or the picture does not load. */
function ShopMark({ shop }: { shop: SoldByShop }) {
  const [broken, setBroken] = useState(false)
  const src = shop.logo && (shop.logo.startsWith('/') || /^https:\/\//i.test(shop.logo)) ? shop.logo : null
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-primary-bg font-heading text-sm font-extrabold text-primary">
      {src && !broken ? (
        // A seller's logo can sit on any host, so it is not sent through the image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={48} height={48} loading="lazy" referrerPolicy="no-referrer"
          className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <span aria-hidden="true">{initials(shop.name)}</span>
      )}
    </span>
  )
}

export default function SoldBy({ shop, linkBase, showFollow, onLive, follow, onFollowChange }: Props) {
  const onLiveRef = useRef(onLive)
  useEffect(() => { onLiveRef.current = onLive }, [onLive])

  // One read per page view. A failure leaves the page as it was built.
  useEffect(() => {
    let active = true
    fetch(`/api/shops/${encodeURIComponent(shop.slug)}/state`, { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (active) onLiveRef.current(readShopLive(data)) })
      .catch(() => { if (active) onLiveRef.current(null) })
    return () => { active = false }
  }, [shop.slug])

  const store = storeHref(linkBase, shop.slug)
  const joined = joinedText(shop.joined)
  const reviewed = shop.ratingCount > 0

  return (
    <section aria-label={`Sold by ${shop.name}`} data-sold-by={shop.slug}
      className="glass-panel p-5">
      <p className="text-xs font-semibold text-slate-500">Sold by</p>
      <div className="mt-2 flex items-start gap-3">
        <ShopMark shop={shop} />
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
          <Link href={store} className="mt-2.5 inline-flex min-h-11 items-center gap-0.5 text-sm font-semibold text-primary transition-colors duration-200 hover:text-primary-dark sm:min-h-0">
            Visit store <ChevronRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  )
}
