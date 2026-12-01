'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Heart, ShoppingCart, Truck, User } from 'lucide-react'
import { useCart } from '@/context/CartContext'
import CartDrawer from '@/components/ui/CartDrawer'
import MarketSearch from '@/components/market/MarketSearch'
import CategoryBar, { type ChromeCategory } from '@/components/market/CategoryBar'
import { splitBrandName } from '@/lib/site-settings-shared'
import { cartLabel as nameCart } from '@/lib/market/chrome'
import { probeProfile, type ProbedProfile } from '@/components/market/profile-probe'
import { focusMainAfter } from '@/lib/market/route-focus'

// The Marketplace header, drawn by Navbar when the shell is Marketplace. Sticky and in the
// page's flow (market.css, .mk-hd). Under 1024px: the brand and the account entry (and, from
// 640px, Wishlist and Cart), then the search, which alone stays in view. From 1024px: one row
// (brand, search, Track order, Wishlist, Account, Cart) and the category bar, both in view.
// The HTML is the same for every visitor: who is signed in comes from the account probe, and
// until it answers the account slot holds a person icon at its final width.

type Profile = ProbedProfile

function initials(p: Profile): string {
  const src = (p.name && p.name.trim()) || p.email.trim() || '?'
  const parts = src.trim().split(/\s+/).slice(0, 2)
  return parts.map(s => s[0]?.toUpperCase() ?? '').join('') || src[0].toUpperCase()
}

export interface MarketHeaderProps {
  siteName: string
  logoUrl: string
  brandSplit?: { primary: string; accent: string }
  categories?: ChromeCategory[]
  marketplace?: boolean
}

export default function MarketHeader({ siteName, logoUrl, brandSplit, categories = [], marketplace = false }: MarketHeaderProps) {
  const { count } = useCart()
  const pathname = usePathname()
  // undefined: the probe has not answered; null: signed out.
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined)
  const [returnTo, setReturnTo] = useState('/')

  // The same probe Classic's header makes, again on every route change, so the entry clears
  // after signing out. Where to come back to after signing in is read here, never in render.
  useEffect(() => {
    // The bottom navigation asks in the same commit; they share the one request (profile-probe).
    let live = true
    probeProfile().then(p => {
      if (!live) return
      setProfile(p)
      setReturnTo(window.location.pathname + window.location.search)
    })
    return () => { live = false }
  }, [pathname])

  // After a client navigation to another page, focus goes to main (route-focus.ts), so a
  // keyboard or screen reader user starts on the new page and not on the link they left.
  const lastPath = useRef<string | null>(null)
  useEffect(() => {
    const previous = lastPath.current
    lastPath.current = pathname
    const active = document.activeElement
    const inDialog = !!(active && active.closest('dialog[open]'))
    if (!focusMainAfter(previous, pathname, inDialog)) return
    // A task later, so a sheet closed by the same click (its close event gives focus back to
    // its opener first) does not take focus back from main.
    const t = window.setTimeout(() => document.getElementById('main')?.focus({ preventScroll: true }), 0)
    return () => window.clearTimeout(t)
  }, [pathname])

  const { primary, accent } = brandSplit ?? splitBrandName(siteName)
  const cartLabel = nameCart(count)

  return (
    <>
      <a href="#main" className="mk-skip">Skip to content</a>
      <header className="mk-hd">
        <div className="mk-wrap mk-hd-in">
          <Link href="/" className="mk-brand" aria-label={`${siteName} home`}>
            <Image src={logoUrl} alt="" width={32} height={32} unoptimized />
            <span className="mk-brand-w" aria-hidden="true">{primary}{accent && <b>{accent}</b>}</span>
          </Link>

          <MarketSearch marketplace={marketplace} siteName={siteName} />

          <div className="mk-hd-acts">
            <Link href="/track-order" prefetch={false} className="mk-hd-a mk-hd-desk">
              <Truck size={20} aria-hidden="true" /><span>Track order</span>
            </Link>
            <Link href="/account/wishlist" prefetch={false} className="mk-hd-a mk-hd-wide" aria-label="Wishlist">
              <Heart size={20} aria-hidden="true" /><span className="mk-hd-label" aria-hidden="true">Wishlist</span>
            </Link>
            {profile ? (
              <Link href="/account" prefetch={false} className="mk-hd-a mk-hd-acct" aria-label="Your account">
                <span className="mk-avatar" aria-hidden="true">{initials(profile)}</span>
                <span className="mk-hd-label" aria-hidden="true">Account</span>
              </Link>
            ) : profile === null ? (
              <Link href={`/login?returnTo=${encodeURIComponent(returnTo)}`} prefetch={false} className="mk-hd-a mk-hd-acct">
                <User size={20} aria-hidden="true" /><span>Sign in</span>
              </Link>
            ) : (
              <Link href="/account" prefetch={false} className="mk-hd-a mk-hd-acct" aria-label="Account">
                <User size={20} aria-hidden="true" />
              </Link>
            )}
            <Link href="/cart" prefetch={false} className="mk-hd-a mk-hd-wide" aria-label={cartLabel}>
              <ShoppingCart size={20} aria-hidden="true" />
              <span className="mk-hd-label" aria-hidden="true">Cart</span>
              <span className="mk-cnt" aria-hidden="true">{count > 99 ? '99+' : count}</span>
            </Link>
          </div>
        </div>
        <CategoryBar categories={categories} marketplace={marketplace} />
      </header>
      {/* In Marketplace CartDrawer draws the "Added to cart" note (CartNote), not the drawer: a
          non-silent add from a Classic part still rendered here (the wishlist, TrendingStack) needs
          somewhere to show that it happened. */}
      <CartDrawer />
    </>
  )
}
