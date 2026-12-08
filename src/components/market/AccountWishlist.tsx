'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { Heart, LogIn, PauseCircle } from 'lucide-react'
import ProductCard from '@/components/ui/ProductCard'
import type { CardProduct, PublicShop } from '@/lib/catalog/public-product'
import { modeTag } from '@/lib/catalog/shop-face'
import { isSaved, savedIds, subscribe } from '@/lib/wishlist-client'
import { Btn, Chip, EmptyState, Notice } from './ui'

// The wishlist in the Marketplace layout: a grid of product cards with the heart filled. Pressing
// the heart removes the product (the card's note offers Undo, which brings it back here). A product
// whose shop is not taking orders keeps the tag and has no add button. Data: GET /api/wishlist,
// read by the page; the hearts use the shared wishlist read.

export interface WishItem {
  id: string; name: string; slug: string; price: number; salePrice?: number | null; images: string[]
  rating: number; reviewCount: number; stock: number; brand?: string | null
  category?: { name: string; slug: string } | null
  shop?: PublicShop | null
  takingOrders?: boolean
  closedReason?: string | null
  until?: string | null
}

let version = 0
const bump = () => { version++ }
function subscribeVersion(cb: () => void) {
  return subscribe(() => { bump(); cb() })
}

export default function AccountWishlist({ status, items, showShops }: {
  status: 'loading' | 'unauthenticated' | 'ready' | 'error'
  items: WishItem[]
  showShops: boolean
}) {
  // Re-render whenever a heart changes; hide what is no longer saved once the shared read is in.
  useSyncExternalStore(subscribeVersion, () => version, () => 0)
  const [read, setRead] = useState(false)
  useEffect(() => {
    if (status !== 'ready') return
    let live = true
    savedIds().then(() => { if (live) setRead(true) })
    return () => { live = false }
  }, [status])

  const shown = read ? items.filter(p => isSaved(p.id)) : items

  return (
    <div className="mk-acct-stack">
      <div className="mk-acct-pagehead">
        <h1 className="mk-acct-h1">Wishlist</h1>
        {status === 'ready' && shown.length > 0 && <span className="mk-acct-muted">{shown.length} {shown.length === 1 ? 'product' : 'products'}</span>}
      </div>

      {status === 'loading' && (
        <div className="mk-grid" aria-busy="true" aria-label="Loading your wishlist">
          {[0, 1, 2, 3].map(i => <div key={i} className="mk-acct-ph mk-acct-ph-card" />)}
        </div>
      )}

      {status === 'unauthenticated' && (
        <Notice tone="info" icon={LogIn} title="Your session has ended"
          actions={<Btn variant="primary" href="/login?returnTo=%2Faccount%2Fwishlist">Sign in again</Btn>}>
          Your saved products are kept with your account.
        </Notice>
      )}

      {status === 'error' && (
        <Notice title="Your wishlist could not be loaded"
          actions={<Btn type="button" onClick={() => window.location.reload()}>Try again</Btn>} />
      )}

      {status === 'ready' && shown.length === 0 && (
        <EmptyState icon={Heart} title="Nothing saved yet" actions={<Btn variant="primary" href="/products">Browse products</Btn>}>
          Press the heart on a product to keep it here.
        </EmptyState>
      )}

      {status === 'ready' && shown.length > 0 && (
        <ul className="mk-grid mk-acct-wish">
          {shown.map(p => {
            const closed = p.takingOrders === false
            const product: CardProduct = {
              id: p.id, name: p.name, slug: p.slug, price: p.price, salePrice: p.salePrice, images: p.images,
              rating: p.rating, reviewCount: p.reviewCount, stock: p.stock, brand: p.brand,
              ...(p.category ? { category: { name: p.category.name } } : {}),
              ...(showShops && p.shop ? { shop: p.shop } : {}),
              ...(closed ? { canOrder: false as const } : {}),
            }
            return (
              <li key={p.id} className="mk-acct-wish-cell">
                <ProductCard product={product} />
                {closed && <Chip tone="warn" icon={PauseCircle}>{modeTag(p.closedReason, p.until, new Date())}</Chip>}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
