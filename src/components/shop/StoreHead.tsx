'use client'

import Image from 'next/image'
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Star } from 'lucide-react'
import FollowButton from '@/components/shop/FollowButton'
import ShopMark from '@/components/shop/ShopMark'
import Awning from '@/components/shop/Awning'
import { countText, joinedText, ratingText } from '@/lib/catalog/shop-face'
import { shopAccentHex } from '@/lib/catalog/shop-look'

// The head of a Marketplace store page, in the three forms the templates use: `large` (Shop front:
// full awning, the 80px mark over the cover's edge, the name and Follow on one row from 640px),
// `slim` (Catalogue with the thin awning, Deals first with the full one: the 56px mark beside the
// name, Follow at full width under it on a narrow screen), `centred` (Collections: the 80px mark
// and a large name, centred). The cover, or with no photo the band tinted with the shop's colour,
// sits above it when the template uses one. Every form holds the name as the page's h1, the mark,
// the standing and the Follow button: StoreFront places this block in every template.
// Until the new header is built, Modern and Classic use `large`, Market `slim` with the thin
// awning, and Editorial `centred`.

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

export default function StoreHead({ shop, form, awning, cover, banner, followers, follow }: {
  shop: StoreHeadShop
  form: 'large' | 'slim' | 'centred'
  awning: 'full' | 'thin'
  /** What sits above the head: the cover photo, the tinted band, or nothing. */
  cover: 'cover' | 'tint' | null
  /** The cover's address (a file of this site), when `cover` is 'cover'. */
  banner: string | null
  followers: number
  /** False in the seller's and the admin's previews: nothing can be followed there. */
  follow: boolean
}) {
  const [count, setCount] = useState(followers)
  const joined = joinedText(shop.joined)
  const shopStyle = { '--shop': shopAccentHex(shop.accent, shop.slug) } as CSSProperties
  const reviewed = shop.ratingCount > 0
  const mark = { name: shop.name, slug: shop.slug, logo: shop.logo, accent: shop.accent }

  const meta = (
    <p className="mk-sf-meta">
      <span>
        {reviewed && <Star size={14} aria-hidden="true" />}
        {ratingText(shop.ratingAvg, shop.ratingCount)}
      </span>
      <span>{countText(shop.productCount, 'product')}</span>
      <span>{countText(count, 'follower')}</span>
      {joined && <span>{joined}</span>}
    </p>
  )
  const button = (block: boolean) => (
    <FollowButton slug={shop.slug} shopName={shop.name} onChange={s => setCount(s.followers)} block={block} />
  )

  return (
    <header className={`mk-sf-head mk-sf-head-${form}`} data-shop-header={shop.slug} style={shopStyle}>
      {cover === 'cover' && banner ? (
        <div className="mk-sf-cover">
          <Image src={banner} alt="" fill priority sizes="100vw" className="mk-sf-cover-img" />
        </div>
      ) : cover === 'tint' ? (
        <div className="mk-sf-tint" aria-hidden="true" />
      ) : null}
      <Awning accent={shop.accent} slug={shop.slug} size={awning} />
      {form === 'centred' ? (
        <div className={`mk-wrap mk-sf-id-centred${cover ? ' mk-sf-lift' : ''}`}>
          <ShopMark shop={mark} size={80} ring decorative />
          <h1 className="mk-sf-name mk-sf-name-xl">{shop.name}</h1>
          {meta}
          {follow && <div className="mk-sf-follow">{button(false)}</div>}
        </div>
      ) : form === 'large' ? (
        <div className={`mk-wrap mk-sf-id-large${cover ? ' mk-sf-lift' : ''}`}>
          <ShopMark shop={mark} size={80} ring decorative />
          <div className="mk-sf-row">
            <div className="mk-sf-idtext">
              <h1 className="mk-sf-name">{shop.name}</h1>
              {meta}
            </div>
            {follow && <div className="mk-sf-follow">{button(false)}</div>}
          </div>
        </div>
      ) : (
        <div className="mk-wrap mk-sf-id-slim">
          <div className="mk-sf-row">
            <ShopMark shop={mark} size={56} decorative />
            <div className="mk-sf-idtext">
              <h1 className="mk-sf-name">{shop.name}</h1>
              {meta}
            </div>
            {/* Under 640px it takes its own row at full width; beside the name from 640px. */}
            {follow && <div className="mk-sf-follow mk-sf-follow-wrap">{button(true)}</div>}
          </div>
        </div>
      )}
    </header>
  )
}
