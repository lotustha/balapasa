'use client'

import { useEffect, useState } from 'react'
import type { CardProduct, PublicShop } from '@/lib/catalog/public-product'
import { SectionHead } from '@/components/market/ui'
import Shelf from '@/components/market/Shelf'
import MarketCard from '@/components/market/MarketCard'

// What this browser looked at (the product page keeps the list in localStorage), resolved by
// GET /api/products?slugs=. Drawn only after the page is in the browser, and only when there is
// something to show; it is the last row before the facts, so nothing a visitor is reading moves.

const RV_KEY = 'balapasa_recently_viewed'

interface SlugAnswer {
  id: string; name: string; slug: string; price: number; salePrice: number | null
  salePriceExpiresAt: string | null; images: string[]; rating: number; reviewCount: number
  brand: string | null; shop: PublicShop | null
}

function readSlugs(): string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RV_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string' && s !== '').slice(0, 12) : []
  } catch { return [] }
}

export default function RecentlyViewedRow({ marketplace, exclude }: {
  marketplace: boolean
  /** The product page leaves out the product it is showing. */
  exclude?: string
}) {
  const [products, setProducts] = useState<CardProduct[]>([])

  useEffect(() => {
    const slugs = readSlugs().filter(s => s !== exclude)
    if (slugs.length === 0) return
    let live = true
    fetch(`/api/products?slugs=${slugs.map(encodeURIComponent).join(',')}`)
      .then(res => (res.ok ? res.json() : null))
      .then((data: { products?: SlugAnswer[] } | null) => {
        if (!live || !data || !Array.isArray(data.products)) return
        const bySlug = new Map(data.products.map(p => [p.slug, p]))
        const cards = slugs.flatMap(slug => {
          const p = bySlug.get(slug)
          if (!p) return []
          // The answer carries no stock, so the card claims nothing about it: no "Sold out" (the
          // stock is not given as tracked) and no quick add (the product page has the buy
          // button and the real stock). Nothing of a shop with the marketplace off.
          const card: CardProduct = {
            id: p.id, name: p.name, slug: p.slug, price: p.price, salePrice: p.salePrice,
            images: Array.isArray(p.images) ? p.images : [], rating: p.rating, reviewCount: p.reviewCount,
            brand: p.brand, stock: 0, trackInventory: false, canOrder: false,
          }
          if (p.salePriceExpiresAt && p.salePrice !== null && p.salePrice < p.price) card.saleEndsAt = p.salePriceExpiresAt
          if (marketplace) card.shop = p.shop ?? null
          return [card]
        })
        setProducts(cards)
      })
      .catch(() => { /* an extra row: a failed read shows nothing */ })
    return () => { live = false }
  }, [marketplace, exclude])

  if (products.length === 0) return null
  return (
    <section className="mk-wrap mk-home-sec" aria-labelledby="mk-recent-h">
      <SectionHead id="mk-recent-h" title="Recently viewed" />
      <Shelf label="Recently viewed">
        {products.map(p => <MarketCard key={p.id} product={p} />)}
      </Shelf>
    </section>
  )
}
