'use client'

import { SectionHead } from '@/components/market/ui'
import Shelf from '@/components/market/Shelf'
import MarketCard from '@/components/market/MarketCard'
import type { HomeCategoryRow } from './types'

// A shelf for each of the three best-selling categories with at least four products, up to six
// each, named after the category and leading to its results.

export default function CategoryRows({ rows }: { rows: HomeCategoryRow[] }) {
  return (
    <>
      {rows.map(row => {
        const id = `mk-cat-${row.slug}`
        return (
          <section key={row.slug} className="mk-wrap mk-home-sec" aria-labelledby={id}>
            <SectionHead id={id} title={row.name} href={`/products?category=${encodeURIComponent(row.slug)}`} />
            <Shelf label={row.name}>
              {row.products.map(p => <MarketCard key={p.id} product={p} />)}
            </Shelf>
          </section>
        )
      })}
    </>
  )
}
