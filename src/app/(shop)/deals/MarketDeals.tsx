import { Tag } from 'lucide-react'
import ProductCard from '@/components/ui/ProductCard'
import { Btn, Crumbs, EmptyState } from '@/components/market/ui'
import type { CardProduct } from '@/lib/catalog/public-product'

// /deals in the Marketplace layout (the spec's "Deals"): the title and the count, then a grid of
// cards ending soonest first, as the page's read gives them. Each card made with the sale window
// carries its own timer line inside it, so nothing covers the discount badge. A server component:
// the cards are the only client part.

export default function MarketDeals({ cards, limit }: {
  cards: CardProduct[]
  /** The most the page shows: a full page may not be every sale, so no total is claimed then. */
  limit: number
}) {
  const n = cards.length
  return (
    <div className="mk-wrap mk-res">
      <Crumbs items={[{ label: 'Home', href: '/' }, { label: 'Deals' }]} />
      <div className="mk-res-head">
        <h1 className="mk-res-title">Deals</h1>
        {n > 0 && (
          <p className="mk-res-count">
            {n < limit ? `${n} ${n === 1 ? 'product' : 'products'} on sale, ending soonest first` : `The ${n} sales ending soonest`}
          </p>
        )}
      </div>
      {n === 0 ? (
        <EmptyState icon={Tag} title="No deals right now"
          actions={<Btn href="/products" variant="primary">See all products</Btn>}>
          Sale prices appear here while they last.
        </EmptyState>
      ) : (
        <div className="mk-grid mk-deals">
          {cards.map((p, i) => <ProductCard key={p.id} product={p} priority={i < 4} />)}
        </div>
      )}
    </div>
  )
}
