'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import ProductCard, { type Product } from '@/components/ui/ProductCard'
import { FOLLOWED_ROW, readFollowedRow } from '@/lib/catalog/store-page'
import { followsNote } from '@/lib/catalog/home-market-rules'

// The home page's "From shops you follow" row. The home page is the same cached HTML for
// everyone, so this row is asked for in the browser after the page is shown. The answer is
// empty for a signed-out visitor, for a customer who follows nobody and with the marketplace
// off; then nothing is drawn, and no space is held for it while the answer is on its way.

function noteStore(): Storage | null {
  try { return window.localStorage } catch { return null }
}

export default function FollowedShopsRow() {
  const [products, setProducts] = useState<Product[]>([])

  useEffect(() => {
    let active = true
    fetch(`/api/follows/products?limit=${FOLLOWED_ROW}`, { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!active) return
        const row = readFollowedRow<Product>(data)
        // The note the Marketplace home page reads to hold the row's place (behaviour only).
        if (data) followsNote.write(noteStore(), row.length > 0)
        setProducts(row)
      })
      .catch(() => { /* the row is an extra: a failed read shows nothing */ })
    return () => { active = false }
  }, [])

  if (products.length === 0) return null

  return (
    <section className="py-8 sm:py-10" aria-labelledby="followed-shops-heading" data-home-row="followed-shops">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-center justify-between gap-4 mb-5">
          <h2 id="followed-shops-heading" className="min-w-0 font-heading font-bold text-xl sm:text-2xl text-slate-900">From shops you follow</h2>
          <Link href="/account/following" prefetch={false}
            className="shrink-0 inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-primary hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            Manage <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="th-grid th-grid-fill">
          {products.map(product => (
            <div key={product.id}>
              <ProductCard product={product} />
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
