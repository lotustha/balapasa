'use client'

import type { CardProduct } from '@/lib/catalog/public-product'
import { SectionHead } from '@/components/market/ui'
import Shelf from '@/components/market/Shelf'
import MarketCard from '@/components/market/MarketCard'

// A shelf of product cards under a heading: the flash deals (each card with its timer when its
// sale has an end) and, with another title, the featured products. Nothing when empty.

export default function FlashRow({ id, title, href, linkLabel, products }: {
  id: string
  title: string
  href?: string
  linkLabel?: string
  products: CardProduct[]
}) {
  if (products.length === 0) return null
  return (
    <section className="mk-wrap mk-home-sec" aria-labelledby={id}>
      <SectionHead id={id} title={title} href={href} linkLabel={linkLabel} />
      <Shelf label={title}>
        {products.map(p => <MarketCard key={p.id} product={p} />)}
      </Shelf>
    </section>
  )
}
