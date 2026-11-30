'use client'

import Link from 'next/link'
import { ChevronRight, LayoutGrid, Zap } from 'lucide-react'
import Sheet from '@/components/market/Sheet'
import type { ChromeCategory } from '@/components/market/CategoryBar'

// The bottom navigation's Categories entry: every category with its number of products (most
// first, as the layout reads them), then "All products" and "Deals". A native dialog (Sheet), so
// focus is held inside and Escape closes it; choosing a link closes it too.

export default function CategorySheet({ open, onClose, categories }: {
  open: boolean
  onClose: () => void
  categories: ChromeCategory[]
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Categories" closeLabel="Close categories">
      <ul className="mk-csheet" role="list">
        {categories.map(c => (
          <li key={c.slug}>
            <Link href={`/products?category=${encodeURIComponent(c.slug)}`} prefetch={false} onClick={onClose}>
              <span className="mk-csheet-name">{c.name}</span>
              <span className="mk-csheet-n">
                {c.count}<span className="mk-sr"> {c.count === 1 ? 'product' : 'products'}</span>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      <ul className="mk-csheet mk-csheet-more" role="list">
        <li>
          <Link href="/products" prefetch={false} onClick={onClose}>
            <LayoutGrid size={18} aria-hidden="true" />
            <span className="mk-csheet-name">All products</span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </li>
        <li>
          <Link href="/deals" prefetch={false} onClick={onClose}>
            <Zap size={18} aria-hidden="true" />
            <span className="mk-csheet-name">Deals</span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </li>
      </ul>
    </Sheet>
  )
}
