'use client'

import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useTheme } from '@/components/theme/ThemeProvider'
import type { MarketSection } from '@/lib/theme/presets'
import type { CardProduct } from '@/lib/catalog/public-product'
import { FOLLOWED_ROW, readFollowedRow } from '@/lib/catalog/store-page'
import { followsNote, FOLLOWS_KEY } from '@/lib/catalog/home-market-rules'
import { SectionHead } from '@/components/market/ui'
import Shelf from '@/components/market/Shelf'
import MarketCard from '@/components/market/MarketCard'
import Welcome, { MiniShopTile } from './Welcome'
import CategoryRounds from './CategoryRounds'
import FlashRow from './FlashRow'
import TrendingRow from './TrendingRow'
import CategoryRows from './CategoryRows'
import RecentlyViewedRow from './RecentlyViewedRow'
import FactsStrip from './FactsStrip'
import SellBand from './SellBand'
import type { HomeShop, MarketHomeData } from './types'

// The Marketplace home page (the spec's Home). The sections are placed in the theme's
// `marketHome` order, as Classic's are from `home`. Everything is drawn from what the server read
// when the page was built, except two rows asked for in the browser: the followed-shops row, which
// holds its place only when this browser remembers that the shopper follows shops, and the
// recently-viewed row, the last before the facts. Loaded only in this layout (HomeSections imports
// it with next/dynamic), so Classic visitors never download it.

const noSubscribe = () => () => {}

function noteStore(): Storage | null {
  try { return window.localStorage } catch { return null }
}

// Runs while the HTML is being read, before the first paint: when this browser remembers that the
// shopper follows shops, the slot holds the row's height, so nothing below it moves when the row
// arrives. The slot is marked suppressHydrationWarning for that one attribute.
const HOLD_SCRIPT = `try{if(localStorage.getItem(${JSON.stringify(FOLLOWS_KEY)})==='1')document.currentScript.parentNode.setAttribute('data-mk-hold','')}catch(e){}`

/** "From shops you follow": up to eight new products of the shops this shopper follows. */
function FollowedRow() {
  const [products, setProducts] = useState<CardProduct[] | null>(null)
  const slot = useRef<HTMLDivElement>(null)
  // true while the server renders and while the browser hydrates its HTML; false after.
  const fromServer = useSyncExternalStore(noSubscribe, () => false, () => true)

  useEffect(() => {
    let active = true
    // Nothing to show: the place held for the row (a stale note) is given back at once.
    const release = () => slot.current?.removeAttribute('data-mk-hold')
    fetch(`/api/follows/products?limit=${FOLLOWED_ROW}`, { cache: 'no-store' })
      .then(async res => {
        // Signed out is an empty answer, as is following nobody: the note is cleared. A failure
        // (the network, the server) keeps the note for next time.
        if (res.status === 401) return { products: [] }
        return res.ok ? res.json() : null
      })
      .then(data => {
        if (!active) return
        const row = readFollowedRow<CardProduct>(data)
        if (data) followsNote.write(noteStore(), row.length > 0)
        if (row.length === 0) release()
        setProducts(row)
      })
      .catch(() => {
        if (!active) return
        release()
        setProducts([])
      })
    return () => { active = false }
  }, [])

  return (
    <div ref={slot} className="mk-fol-slot" data-mk-followed="" suppressHydrationWarning>
      {/* In the server's HTML only: React drops it after hydration and never creates it on a client render. */}
      {fromServer && <script dangerouslySetInnerHTML={{ __html: HOLD_SCRIPT }} />}
      {products && products.length > 0 && (
        <section className="mk-wrap mk-home-sec" aria-labelledby="mk-followed-h">
          <SectionHead id="mk-followed-h" title="From shops you follow" href="/account/following" linkLabel="Manage" />
          <Shelf label="From shops you follow">
            {products.map(p => <MarketCard key={p.id} product={p} />)}
          </Shelf>
        </section>
      )}
    </div>
  )
}

/** The Featured shops shelf, drawn under 1024px; from 1024px the tiles are in the welcome card. */
function ShopsShelf({ shops, always }: { shops: HomeShop[]; always: boolean }) {
  if (shops.length === 0) return null
  return (
    <section className={always ? 'mk-wrap mk-home-sec' : 'mk-wrap mk-home-sec mk-ph-only'} aria-labelledby="mk-shops-h">
      <SectionHead id="mk-shops-h" title="Featured shops" href="/shops" linkLabel="All shops" />
      <Shelf label="Featured shops" className="mk-street">
        {shops.map(s => <MiniShopTile key={s.slug} shop={s} />)}
      </Shelf>
    </section>
  )
}

export default function MarketHome({ data }: { data: MarketHomeData }) {
  const { marketHome } = useTheme()
  const has = (s: MarketSection) => marketHome.includes(s)
  const welcome = has('welcome')
  const sections: Record<MarketSection, ReactNode> = {
    categories: <CategoryRounds rounds={data.rounds} />,
    welcome: (
      <Welcome hero={data.hero} rail={data.rail} deal={data.deal} shops={data.shops}
        marketplace={data.marketplace} showShops={has('featuredShops')} spotlight={data.spotlight} />
    ),
    flashDeals: <FlashRow id="mk-flash-h" title="Flash deals" href="/deals" linkLabel="All deals" products={data.flash} />,
    // With the welcome section hidden, the shelf is the only place for the tiles, at every width.
    // From 1024px the tiles sit in the welcome card, unless the banner took the card's place.
    featuredShops: <ShopsShelf shops={data.shops} always={!welcome || data.spotlight.length > 0} />,
    followedShops: data.marketplace ? <FollowedRow /> : null,
    featured: <FlashRow id="mk-featured-h" title="Featured products" href="/products?featured=true" products={data.featured} />,
    trending: <TrendingRow products={data.trending} />,
    newArrivals: data.newArrivals.length > 0 ? (
      <section className="mk-wrap mk-home-sec" aria-labelledby="mk-new-h">
        <SectionHead id="mk-new-h" title="New arrivals" href="/products?sort=newest" />
        <div className="mk-grid">
          {data.newArrivals.map(p => <MarketCard key={p.id} product={p} />)}
        </div>
      </section>
    ) : null,
    categoryRows: <CategoryRows rows={data.categoryRows} />,
    recentlyViewed: <RecentlyViewedRow marketplace={data.marketplace} />,
    facts: <FactsStrip facts={data.facts} />,
    sell: data.marketplace ? <SellBand siteName={data.siteName} /> : null,
  }
  return (
    <div className="mk-home">
      {/* An admin who hid the welcome section: the page still has its one heading. */}
      {!welcome && <h1 className="mk-sr">{data.siteName}</h1>}
      {marketHome.map(id => <Fragment key={id}>{sections[id]}</Fragment>)}
    </div>
  )
}
