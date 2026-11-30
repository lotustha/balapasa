'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutGrid, Store, Zap } from 'lucide-react'

// The Marketplace header's second row on a desktop: All categories, Deals, Shops (marketplace
// on), the six categories with the most products, and "Sell with us" at the right end (shown
// only while vendor listings are live, the spec's default for question 3). Hidden under 1024px,
// where the bottom navigation's Categories entry does this job (market.css, .mk-catbar).

/** A category as the layout's chrome receives it: listable products counted, most first. */
export interface ChromeCategory {
  slug: string
  name: string
  count: number
}

/** How many categories the bar names. */
export const CATEGORY_BAR_SIZE = 6

export default function CategoryBar({ categories, marketplace }: { categories: ChromeCategory[]; marketplace: boolean }) {
  const pathname = usePathname()
  const here = (path: string) => (pathname === path ? 'page' as const : undefined)
  return (
    <nav className="mk-catbar" aria-label="Categories">
      <div className="mk-wrap mk-catbar-in">
        <Link href="/products" prefetch={false}>
          <LayoutGrid size={16} aria-hidden="true" />All categories
        </Link>
        <Link href="/deals" prefetch={false} aria-current={here('/deals')}>
          <Zap size={16} aria-hidden="true" />Deals
        </Link>
        {marketplace && (
          <Link href="/shops" prefetch={false} aria-current={here('/shops')}>
            <Store size={16} aria-hidden="true" />Shops
          </Link>
        )}
        {categories.slice(0, CATEGORY_BAR_SIZE).map(c => (
          <Link key={c.slug} href={`/products?category=${encodeURIComponent(c.slug)}`} prefetch={false}>
            {c.name}
          </Link>
        ))}
        {marketplace && (
          <Link href="/sell" prefetch={false} className="mk-catbar-end" aria-current={here('/sell')}>
            Sell with us
          </Link>
        )}
      </div>
    </nav>
  )
}
