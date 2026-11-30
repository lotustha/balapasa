'use client'

import type { CardProduct } from '@/lib/catalog/public-product'
import { SectionHead } from '@/components/market/ui'
import Shelf from '@/components/market/Shelf'
import MarketCard from '@/components/market/MarketCard'

// The real top five by the trending score, numbered 1 to 5 in place of the badge. The server
// gives nothing when the score yields fewer than three, and then there is no row.

export default function TrendingRow({ products }: { products: CardProduct[] }) {
  if (products.length < 3) return null
  return (
    <section className="mk-wrap mk-home-sec" aria-labelledby="mk-trending-h">
      <SectionHead id="mk-trending-h" title="Trending now" />
      <Shelf label="Trending now">
        {products.map((p, i) => <MarketCard key={p.id} product={p} rank={i + 1} />)}
      </Shelf>
    </section>
  )
}
