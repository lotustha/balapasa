'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowRight, Star } from 'lucide-react'
import FollowButton from '@/components/shop/FollowButton'
import ShopMark from '@/components/shop/ShopMark'
import ShareShop from '@/components/shop/ShareShop'
import { countText, joinedText, ratingText } from '@/lib/catalog/shop-face'
import { shopAccentHex } from '@/lib/catalog/shop-look'
import type { StoreTab } from '@/lib/catalog/store-page'

// The head of a Marketplace store page, in the four forms of the owner's Stitch designs:
// `overlap` (Modern: the shop card overlapping the cover), `band` (Classic: the cover, then the
// shop's details on the same box under it, the mark over the cover's edge), `compact` (Market: a
// band in a dark shade of the shop's colour, no cover), `split` (Editorial: the shop's details
// beside the cover). The cover, or with no photo the band tinted with the shop's colour, sits in
// the head when the template uses one (never on a filtered page). Every form holds the name as
// the page's h1, the mark, the standing and the Follow button: StoreFront places this block in
// every template. Under the card, all but Editorial (whose side rail does the job) draw the
// store tabs row, with the in-shop search at its right.

export interface StoreHeadShop {
  name: string
  slug: string
  logo: string | null
  accent: string | null
  productCount: number
  ratingAvg: number
  ratingCount: number
  /** ISO text of the first day customers could see the shop; null when never stamped. */
  joined: string | null
}

export type StoreHeadForm = 'overlap' | 'band' | 'compact' | 'split'

export default function StoreHead({ shop, form, cover, banner, art, followers, follow, tabs, search }: {
  shop: StoreHeadShop
  form: StoreHeadForm
  /** What the head draws as its cover: the photo, the tinted band, or nothing. */
  cover: 'cover' | 'tint' | null
  /** The cover's address (a file of this site), when `cover` is 'cover'. */
  banner: string | null
  /** For a shop with no banner: pictures of its own products and the line under its name, drawn on the tinted band. */
  art?: { pictures: string[]; line: string | null }
  followers: number
  /** False in the seller's and the admin's previews: nothing can be followed or shared there. */
  follow: boolean
  /** The tabs row (storeTabs); empty for a shop with no products. */
  tabs: StoreTab[]
  /** The in-shop search box, drawn at the right of the tabs row. */
  search: ReactNode
}) {
  const [count, setCount] = useState(followers)
  const joined = joinedText(shop.joined)
  const shopStyle = { '--shop': shopAccentHex(shop.accent, shop.slug) } as CSSProperties
  const reviewed = shop.ratingCount > 0
  const mark = { name: shop.name, slug: shop.slug, logo: shop.logo, accent: shop.accent }
  const all = tabs.find(t => t.key === 'all')

  const coverBox = cover === 'cover' && banner ? (
    <div className="mk-sf-cover">
      <Image src={banner} alt="" fill priority sizes="(min-width: 1280px) 1232px, 100vw" className="mk-sf-cover-img" />
      {form === 'band' && <span className="mk-sf-cover-shade" aria-hidden="true" />}
    </div>
  ) : cover === 'tint' ? (
    // No banner: the shop's colour, a welcome with what it holds, and pictures of its own products,
    // so the cover is never an empty band. Editorial prints the name large beside it: pictures only.
    <div className={`mk-sf-cover mk-sf-tint${art?.pictures.length ? ' mk-sf-tint-has-art' : ''}`}>
      {form !== 'split' && (
        <div className="mk-sf-tint-text">
          <p className="mk-sf-tint-title">Welcome to {shop.name}</p>
          {art?.line && <p className="mk-sf-tint-line">{art.line}</p>}
        </div>
      )}
      {art && art.pictures.length > 0 && (
        <div className="mk-sf-tint-art" aria-hidden="true">
          {art.pictures.map(src => (
            <span key={src} className="mk-sf-tint-pic">
              <Image src={src} alt="" fill sizes="(min-width: 1024px) 200px, 120px" className="mk-sf-cover-img" />
            </span>
          ))}
        </div>
      )}
    </div>
  ) : null

  const shopAll = all && (form === 'compact' || form === 'split') ? (
    <Link href={all.href} prefetch={false} className={`mk-btn mk-sf-all${form === 'split' ? ' mk-btn-pri' : ''}`}>
      Shop all {all.count}{form === 'split' ? ' products' : ''} <ArrowRight size={16} aria-hidden="true" />
    </Link>
  ) : null

  const card = (
    <div className="mk-sf-card">
      <ShopMark shop={mark} size={80} ring decorative />
      <div className="mk-sf-idtext">
        <h1 className="mk-sf-name">{shop.name}</h1>
        <p className="mk-sf-meta">
          <span>
            {reviewed && <Star size={14} aria-hidden="true" />}
            {ratingText(shop.ratingAvg, shop.ratingCount)}
          </span>
          <span>{countText(shop.productCount, 'product')}</span>
          <span>{countText(count, 'follower')}</span>
        </p>
        {joined && <p className="mk-sf-joined">{joined}</p>}
      </div>
      {(follow || shopAll) && (
        <div className="mk-sf-acts">
          {shopAll}
          {follow && (
            <>
              <span className="mk-sf-follow">
                <FollowButton slug={shop.slug} shopName={shop.name} onChange={s => setCount(s.followers)} block />
              </span>
              <ShareShop slug={shop.slug} shopName={shop.name} />
            </>
          )}
        </div>
      )}
    </div>
  )

  return (
    <header className={`mk-sf-head mk-sf-head-${form}${coverBox ? ' mk-sf-has-cover' : ''}`} data-shop-header={shop.slug} style={shopStyle}>
      <div className="mk-wrap">
        <div className="mk-sf-box">
          {coverBox}
          {card}
        </div>
        {form !== 'split' && tabs.length > 0 && (
          <div className="mk-sf-tabbar">
            <nav className="mk-sf-tabs" aria-label={`${shop.name} store`}>
              {tabs.map(t => (
                <Link key={t.key} href={t.href} prefetch={false} aria-current={t.current ? 'page' : undefined}>
                  {t.label}{t.count !== undefined && <span className="mk-sf-n">({t.count})</span>}
                </Link>
              ))}
            </nav>
            {search && <div className="mk-sf-tabfind">{search}</div>}
          </div>
        )}
      </div>
    </header>
  )
}
