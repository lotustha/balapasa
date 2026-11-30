'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { CircleAlert, ShoppingCart, type LucideIcon } from 'lucide-react'
import { useCart } from '@/context/CartContext'
import { cartLabel } from '@/lib/market/chrome'

// A page's action bar under 1024px: the product page (store, cart, Add to cart, Buy now), the
// cart (total, Check out) and the checkout (total, Place order). Fixed to the bottom and 60px
// plus the safe area (market.css, .mk-abar). It carries data-mk-bar, and while one is in the page
// CSS hides the bottom navigation and gives --mk-bottom this bar's height, so the page's last
// line, the note (Toast) and the WhatsApp button all clear it. From 1024px it is not drawn: the
// page shows the same actions in its own body.
//
// For a page's total, `<div className="mk-abar-t"><span>Total</span><b>Rs. 2,300</b></div>`.
// Server pages use the named exports (ActionBarCart, ActionBarReason); a client page may also
// write ActionBar.Cart and ActionBar.Reason.

function ActionBarRoot({ children, label = 'Actions' }: { children: ReactNode; label?: string }) {
  return (
    <div className="mk-abar" data-mk-bar="" role="region" aria-label={label}>
      {children}
    </div>
  )
}

/**
 * A 44px link to the cart with its count, named "Cart, N items". The product page's bar carries
 * it, because that bar takes the place of the navigation that holds the Cart entry.
 */
export function ActionBarCart() {
  const { count } = useCart()
  return (
    <Link href="/cart" prefetch={false} className="mk-ibtn mk-ibtn-line mk-abar-cart" aria-label={cartLabel(count)}>
      <ShoppingCart size={20} aria-hidden="true" />
      {count > 0 && <span className="mk-cnt" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </Link>
  )
}

/**
 * Why the main action cannot go ahead, in the place of the total: an icon and a sentence. The
 * button beside it is always a live one that leads to the fix, never a disabled one.
 */
export function ActionBarReason({ children, icon: Icon = CircleAlert }: { children: ReactNode; icon?: LucideIcon }) {
  return (
    <p className="mk-abar-why">
      <Icon size={18} aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

type ActionBarType = typeof ActionBarRoot & { Cart: typeof ActionBarCart; Reason: typeof ActionBarReason }

const ActionBar = ActionBarRoot as ActionBarType
ActionBar.Cart = ActionBarCart
ActionBar.Reason = ActionBarReason

export default ActionBar
