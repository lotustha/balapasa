'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ShoppingCart, Truck, Trash2, CircleAlert, ChevronLeft } from 'lucide-react'
import type { CartItem } from '@/context/CartContext'
import { formatPrice } from '@/lib/utils'
import { cartCounts } from '@/lib/market/cart'
import { setSaved, knownSignedIn } from '@/lib/wishlist-client'
import { Btn, Chip, EmptyState, Notice, SectionHead } from '@/components/market/ui'
import ActionBar from '@/components/market/ActionBar'
import { useToast } from '@/components/market/Toast'
import CartLines from '@/components/market/CartLines'
import SummaryCard, { type SummaryRow } from '@/components/market/SummaryCard'
import RecentlyViewedRow from '@/components/home/market/RecentlyViewedRow'

// The Marketplace cart in its Phase A form: one card of lines, the summary, the action bar under
// 1024px and a pinned summary from it. Drawn by the cart page when cartArrangement says
// 'market-flat'. Every figure is the cart page's own (passed in), so the two arrangements
// cannot disagree: the free-delivery line, the items that need attention, the promotions, VAT.

export interface MarketCartProps {
  items: CartItem[]
  removeItem: (key: string) => void
  updateQty: (key: string, qty: number) => void
  clearCart: () => void
  subtotal: number
  totalSavings: number
  autoDiscount: number
  deliverySubsidy: number
  vatAmount: number
  vatRate: number
  grandTotal: number
  toFreeDelivery: number
  deliveryPct: number
  freeThreshold: number
  freeDeliveryUnlocked: boolean
  staleItems: { id: string; key: string; name: string; reason: string }[]
}

interface TopCategory { slug: string; name: string }

/** The empty cart's extras: the real top categories, and whether shops are open to browse. */
function useEmptyExtras(empty: boolean) {
  const [categories, setCategories] = useState<TopCategory[]>([])
  const [shops, setShops] = useState(false)
  useEffect(() => {
    if (!empty) return
    let live = true
    fetch('/api/categories?sort=sales&limit=5')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { categories?: TopCategory[] } | null) => {
        if (live && d && Array.isArray(d.categories)) setCategories(d.categories.filter(c => c && c.slug && c.name).slice(0, 5))
      })
      .catch(() => {})
    // The shops route exists only while the marketplace is on (404 otherwise), so its answer
    // is the switch: "Browse shops" is offered only when there are shops to browse.
    fetch('/api/shops')
      .then(r => { if (live) setShops(r.ok) })
      .catch(() => {})
    return () => { live = false }
  }, [empty])
  return { categories, shops }
}

export default function MarketCart(p: MarketCartProps) {
  const toast = useToast()
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const empty = p.items.length === 0
  const extras = useEmptyExtras(empty)
  const { units } = cartCounts(p.items)
  const unitsText = `${units} ${units === 1 ? 'item' : 'items'}`

  async function moveToWishlist(item: CartItem) {
    const key = item.variantId ? `${item.id}:${item.variantId}` : item.id
    if (busy.has(key)) return
    setBusy(prev => new Set(prev).add(key))
    const result = knownSignedIn() === false ? 'signed-out' : await setSaved(item.id, true)
    setBusy(prev => { const next = new Set(prev); next.delete(key); return next })
    if (result === 'ok') {
      p.removeItem(key)
      toast.show('Moved to your wishlist', { label: 'View wishlist', href: '/account/wishlist' })
    } else if (result === 'signed-out') {
      toast.show('Sign in to save products', { label: 'Sign in', href: `/login?returnTo=${encodeURIComponent('/cart')}` })
    } else {
      toast.show('Could not update your wishlist. Try again.')
    }
  }

  if (empty) {
    return (
      <div className="mk-cart">
        <div className="mk-wrap">
        <h1 className="mk-res-title">Your cart</h1>
        <div className="mk-cart-empty">
          <EmptyState icon={ShoppingCart} title="Your cart is empty"
            actions={(
              <>
                <Btn variant="primary" href="/products">Browse products</Btn>
                {extras.shops && <Btn href="/shops">Browse shops</Btn>}
              </>
            )}>
            Add products and they wait here until you check out.
          </EmptyState>
        </div>
        {extras.categories.length > 0 && (
          <section className="mk-cart-sec" aria-labelledby="mk-cart-cats">
            <SectionHead id="mk-cart-cats" title="Popular categories" />
            <div className="mk-chips">
              {extras.categories.map(c => (
                <Chip key={c.slug} href={`/products?category=${encodeURIComponent(c.slug)}`}>{c.name}</Chip>
              ))}
            </div>
          </section>
        )}
        </div>
        <RecentlyViewedRow marketplace={extras.shops} />
      </div>
    )
  }

  const rows: SummaryRow[] = [
    { label: `Items (${units})`, value: formatPrice(p.subtotal) },
  ]
  if (p.totalSavings > 0) rows.push({ label: 'You save', value: `− ${formatPrice(p.totalSavings)}`, tone: 'save' })
  if (p.autoDiscount > 0) rows.push({ label: 'Promo discount', value: `− ${formatPrice(p.autoDiscount)}`, tone: 'save' })
  rows.push({ label: 'Delivery', value: 'Worked out at checkout', tone: 'muted' })
  if (p.deliverySubsidy > 0) rows.push({ label: 'Delivery discount', value: `− ${formatPrice(p.deliverySubsidy)} at checkout`, tone: 'save' })
  if (p.vatAmount > 0) rows.push({ label: `VAT (${Math.round(p.vatRate * 100)}%) included`, value: formatPrice(p.vatAmount), small: true })

  return (
    <div className="mk-wrap mk-cart" data-mk-nofoot="">
      <div className="mk-cart-head">
        <div>
          <h1 className="mk-res-title">Your cart</h1>
          <p className="mk-cart-count">{unitsText}</p>
        </div>
        <Btn variant="quiet" onClick={p.clearCart} icon={<Trash2 size={18} />}>Remove all</Btn>
      </div>

      {p.toFreeDelivery > 0 ? (
        <div className="mk-cart-free">
          <p><Truck size={18} aria-hidden="true" /><span>Add <b>{formatPrice(p.toFreeDelivery)}</b> more for free delivery.</span></p>
          <span className="mk-cart-bar" aria-hidden="true"><span style={{ width: `${Math.round(p.deliveryPct)}%` }} /></span>
        </div>
      ) : p.freeDeliveryUnlocked ? (
        <div className="mk-cart-free">
          <p><Truck size={18} aria-hidden="true" /><span><b>Free delivery</b> on this order (over {formatPrice(p.freeThreshold)}).</span></p>
        </div>
      ) : null}

      {p.staleItems.length > 0 && (
        <Notice icon={CircleAlert} title="Some items need your attention" className="mk-cart-stale">
          <ul className="mk-cart-stale-list">
            {p.staleItems.map(s => (
              <li key={s.key}>
                <span><b>{s.name}</b>: {s.reason}</span>
                <Btn onClick={() => p.removeItem(s.key)} aria-label={`Remove ${s.name} from cart`}>Remove</Btn>
              </li>
            ))}
          </ul>
          <p>Remove or change these before you check out, or the order cannot be placed.</p>
        </Notice>
      )}

      <div className="mk-cart-grid">
        <div className="mk-cart-card">
          <CartLines items={p.items} onQty={p.updateQty} onRemove={p.removeItem} onWish={moveToWishlist} busy={busy} />
        </div>
        <SummaryCard id="mk-cart-sum" rows={rows} total={formatPrice(p.grandTotal)} className="mk-cart-sum">
          <Btn variant="primary" size="lg" block href="/checkout" className="mk-dt-only mk-sum-go">Check out</Btn>
          <Link href="/products" prefetch={false} className="mk-sum-back">
            <ChevronLeft size={16} aria-hidden="true" />Continue shopping
          </Link>
        </SummaryCard>
      </div>

      <ActionBar label="Cart total">
        <div className="mk-abar-t"><span>Total, {unitsText}</span><b>{formatPrice(p.grandTotal)}</b></div>
        <Btn variant="primary" href="/checkout">Check out</Btn>
      </ActionBar>
    </div>
  )
}
