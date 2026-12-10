'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronRight, ImageOff, MapPin, Store, Zap, Star, Package } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { shownPrice } from '@/lib/market/card'
import { hasTimer } from '@/lib/market/time'
import { countText, productHref, ratingText, storeHref } from '@/lib/catalog/shop-face'
import { Btn } from '@/components/market/ui'
import Countdown from '@/components/market/Countdown'
import Awning from '@/components/shop/Awning'
import ShopMark from '@/components/shop/ShopMark'
import ShopLine from '@/components/shop/ShopLine'
import Spotlight from './Spotlight'
import type { HomeDeal, HomeHero, HomeRailItem, HomeShop, SpotlightSlide } from './types'

// The welcome section (the spec's Home, `welcome`). Both forms are in the HTML and CSS shows one,
// so a cached page serves every width with no shift:
//   under 1024px: one line with the hero headline (the page's h1, two lines at most), the quick
//   links, then the deal of the day;
//   from 1024px: the category list, the welcome card (headline, sub-heading, the two buttons and,
//   when the Featured shops section is on, the shop tiles), and the deal of the day.
// Exactly one h1 is displayed at any width. With no deal of the day the block closes up.
// With spotlight slides, the banner takes the strip's place (under 1024px) and the card's (from
// 1024px), the headline stays the page's one h1 for screen readers only, and the shop tiles leave
// the card (MarketHome then draws the Featured shops shelf at every width).

/** A shop as a small tile: the awning, its mark, its name, its rating and how much it sells. */
export function MiniShopTile({ shop }: { shop: HomeShop }) {
  return (
    <article className="mk-st">
      <Awning accent={shop.accent} slug={shop.slug} />
      <Link href={storeHref(undefined, shop.slug)} prefetch={false} className="mk-st-main" {...(shop.sponsored ? { rel: 'sponsored' } : {})}>
        <ShopMark shop={shop} size={56} ring decorative />
        <span className="mk-st-name">{shop.name}</span>
        <span className="mk-st-meta">
          {shop.ratingCount > 0 && <Star size={14} aria-hidden="true" />}
          {ratingText(shop.ratingAvg, shop.ratingCount)}
        </span>
        <span className="mk-st-meta">{countText(shop.productCount, 'product')}</span>
        {shop.sponsored && <span className="mk-pc-sp">Sponsored</span>}
      </Link>
    </article>
  )
}

/** The deal of the day: one product on sale now, its timer, and how much of the sale is gone. */
function DealOfDay({ deal, headingId }: { deal: HomeDeal; headingId: string }) {
  // Set only when the timer reaches zero (in an effect): the price is then the regular one.
  const [ended, setEnded] = useState(false)
  const price = shownPrice({ price: deal.price, salePrice: deal.salePrice, saleEndsAt: deal.saleEndsAt }, ended)
  const href = productHref(undefined, deal.slug)
  return (
    <aside className="mk-dod" aria-labelledby={headingId}>
      <div className="mk-dod-h">
        <h2 id={headingId} className="mk-sec-title">Deal of the day</h2>
        {deal.saleEndsAt && hasTimer(deal.saleEndsAt) && <Countdown endsAt={deal.saleEndsAt} onEnd={() => setEnded(true)} />}
      </div>
      <Link href={href} prefetch={false} className="mk-dod-body">
        <span className="mk-dod-pic">
          {deal.image ? (
            <Image src={deal.image} alt={deal.name} fill sizes="(max-width:1024px) 104px, 170px" className="mk-pc-img" />
          ) : (
            <span className="mk-pc-ph" aria-hidden="true"><ImageOff /></span>
          )}
        </span>
        <span className="mk-dod-t">
          <span className="mk-dod-name">{deal.name}</span>
          <span className="mk-pc-price">
            <span className="mk-pc-now">{formatPrice(price.price)}</span>
            {price.was !== null && <s className="mk-pc-was"><span className="mk-sr">was </span>{formatPrice(price.was)}</s>}
          </span>
          {price.was !== null && <span className="mk-chip mk-chip-deal">Save {formatPrice(price.was - price.price)}</span>}
        </span>
      </Link>
      {!ended && deal.claimed !== null && (
        <div className="mk-dod-claim">
          <span className="mk-bar" aria-hidden="true"><i style={{ width: `${deal.claimed}%` } as CSSProperties} /></span>
          <p className="mk-dod-claim-t">
            <b>{deal.claimed}% claimed</b>
            <span>{deal.stock > 0 ? `${deal.stock} left at this price` : 'None left at this price'}</span>
          </p>
        </div>
      )}
      {(deal.shop || (!ended && deal.limit)) && (
        <div className="mk-dod-foot">
          {deal.shop && <ShopLine name={deal.shop.name} shop={deal.shop} />}
          {!ended && deal.limit ? <span className="mk-dod-limit">Limit {deal.limit} per customer</span> : null}
        </div>
      )}
    </aside>
  )
}

export default function Welcome({ hero, rail, deal, shops, marketplace, showShops, spotlight }: {
  hero: HomeHero
  rail: HomeRailItem[]
  deal: HomeDeal | null
  /** The Featured shops tiles; drawn in the card only when `showShops`. */
  shops: HomeShop[]
  marketplace: boolean
  showShops: boolean
  /** The banner's slides; empty draws the headline strip and the welcome card as before. */
  spotlight: SpotlightSlide[]
}) {
  const banner = spotlight.length > 0
  const tiles = !banner && showShops && shops.length > 0
  const quick = [
    { href: '/deals', label: 'Flash deals', icon: Zap },
    ...(marketplace ? [{ href: '/shops', label: 'All shops', icon: Store }] : []),
    { href: '/track-order', label: 'Track order', icon: MapPin },
    ...(marketplace ? [{ href: '/sell', label: 'Sell with us', icon: Package }] : []),
  ]
  return (
    <section className="mk-wrap mk-wel" aria-label="Welcome">
      {/* Under 1024px: the strip and the quick links. */}
      {banner ? (
        <>
          <h1 className="mk-sr">{hero.headline}</h1>
          <div className="mk-spot-ph-wrap"><Spotlight slides={spotlight} variant="phone" /></div>
        </>
      ) : (
        <div className="mk-wel-strip"><h1>{hero.headline}</h1></div>
      )}
      <nav className="mk-wel-quick" aria-label="Quick links">
        <ul className="mk-chips">
          {quick.map(({ href, label, icon: Icon }) => (
            <li key={href}>
              <Link href={href} prefetch={false} className="mk-chip mk-chip-ctl">
                <Icon size={16} aria-hidden="true" />{label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className={deal ? 'mk-wel-grid' : 'mk-wel-grid mk-wel-nodeal'}>
        {/* From 1024px: the category list and the welcome card. */}
        <nav className="mk-wel-rail" aria-label="All categories">
          <ul>
            {rail.map(c => (
              <li key={c.slug}>
                <Link href={`/products?category=${encodeURIComponent(c.slug)}`} prefetch={false}>
                  <span className="mk-wel-rail-n">{c.name}</span>
                  <span className="mk-wel-rail-c">{c.count}</span>
                </Link>
              </li>
            ))}
            <li>
              <Link href="/products" prefetch={false} className="mk-wel-rail-all">
                All products<ChevronRight size={16} aria-hidden="true" />
              </Link>
            </li>
          </ul>
        </nav>
        {banner && <div className="mk-spot-wide-wrap"><Spotlight slides={spotlight} variant="wide" /></div>}
        {/* Without the shop tiles the card's words sit in the middle of its height, not at the top of an empty block. */}
        {!banner && <div className={tiles ? 'mk-wel-card' : 'mk-wel-card mk-wel-card-plain'}>
          <h1>{hero.headline}</h1>
          {hero.subhead && <p>{hero.subhead}</p>}
          {(hero.primary || hero.secondary) && (
            <div className="mk-wel-cta">
              {hero.primary && <Btn href={hero.primary.href} variant="primary" prefetch={false}>{hero.primary.label}</Btn>}
              {hero.secondary && <Btn href={hero.secondary.href} prefetch={false}>{hero.secondary.label}</Btn>}
            </div>
          )}
          {tiles && (
            <div className="mk-wel-shops">
              <div className="mk-sec-h">
                <h2 className="mk-sec-title" id="mk-wel-shops-h">Featured shops</h2>
                <div className="mk-sec-aside">
                  <Link href="/shops" prefetch={false} className="mk-more">
                    All shops<ChevronRight size={16} aria-hidden="true" />
                  </Link>
                </div>
              </div>
              <ul className="mk-wel-street" aria-labelledby="mk-wel-shops-h">
                {shops.slice(0, 4).map(s => <li key={s.slug}><MiniShopTile shop={s} /></li>)}
              </ul>
            </div>
          )}
        </div>}
        {deal && <DealOfDay deal={deal} headingId="mk-dod-h" />}
      </div>
    </section>
  )
}
