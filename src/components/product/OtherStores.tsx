'use client'

import Link from 'next/link'
import { Check, ShoppingCart } from 'lucide-react'
import ShopMark from '@/components/shop/ShopMark'
import { formatPrice } from '@/lib/utils'
import { offerUnitPrice } from '@/lib/offer-line'
import type { ProductDetail } from '@/components/product/useProductDetail'

// "Other stores selling this": the same product from the platform's other shops, each with its own
// price and stock and its own Add to cart. Only offers the checkout would sell reach the page
// (offersForPage), for the option chosen now. The main buy box above is unchanged; nothing shows
// in the admin preview or when there is no offer. Each offer is gated by its own store, so a
// closure of the product's own shop does not hide another store that is open.
export default function OtherStores({ d, market = false }: { d: ProductDetail; market?: boolean }) {
  const offers = d.storeOffers
  if (offers.length === 0 || d.preview) return null
  const linkBase = d.linkBase ?? ''

  return (
    <section
      aria-labelledby="other-stores-h"
      className={market ? 'mk-pd-card mk-pd-block' : 'glass-panel p-5'}
    >
      <h2 id="other-stores-h" className={market ? 'mk-pd-h' : 'font-heading text-base font-bold text-slate-900'}>
        Other stores selling this
      </h2>
      <ul className="mt-3 divide-y divide-slate-200/70">
        {offers.map(o => {
          const price = offerUnitPrice(o)
          const added = d.addedOffer === o.id
          return (
            <li key={o.id} className="flex items-center gap-3 py-3">
              <ShopMark shop={o.shop} size={44} decorative classic="following" />
              <div className="min-w-0 flex-1">
                <Link href={`${linkBase}/shop/${o.shop.slug}`} prefetch={false}
                  className="block truncate text-sm font-bold text-slate-900 hover:text-primary">
                  {o.shop.name}
                </Link>
                <p className="text-xs text-slate-500">
                  <span className="font-bold text-slate-900">{formatPrice(price)}</span>
                  {price < o.price && <span className="ml-1.5 line-through">{formatPrice(o.price)}</span>}
                  <span className="ml-1.5">· {o.stock <= 5 ? `Only ${o.stock} left` : 'In stock'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => d.addOffer(o)}
                aria-label={`Add to cart from ${o.shop.name}`}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-primary/30 px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary hover:text-white"
              >
                {added ? <Check size={16} aria-hidden="true" /> : <ShoppingCart size={16} aria-hidden="true" />}
                {added ? 'Added' : 'Add to cart'}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
