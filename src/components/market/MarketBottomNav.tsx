'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, LayoutGrid, ShoppingCart, Store, User, Zap } from 'lucide-react'
import { useCart } from '@/context/CartContext'
import CategorySheet from '@/components/market/CategorySheet'
import type { ChromeCategory } from '@/components/market/CategoryBar'
import { probeProfile } from '@/components/market/profile-probe'
import { accountHref, bottomNavCurrent, cartLabel, type BottomNavEntry } from '@/lib/market/chrome'

// The Marketplace bottom navigation, drawn by BottomNav under 1024px when the shell is
// Marketplace: Home, Categories (a sheet), Shops (Deals with the switch off), Cart, Account. Five
// flat entries, 60px plus the safe area (market.css, .mk-bnav). The current entry has
// aria-current="page", bolder ink text and a 3px mark in the accent text colour. A page with an
// action bar (ActionBar, data-mk-bar) takes this bar's place: CSS hides it while one is present.
// The spacer before it keeps the page's last line, the footer's included, clear of whichever bar
// is showing (its height is --mk-bottom).

export default function MarketBottomNav({ categories = [], marketplace = false }: {
  categories?: ChromeCategory[]
  marketplace?: boolean
}) {
  const pathname = usePathname()
  const { count } = useCart()
  const [sheet, setSheet] = useState(false)
  // undefined until the account probe answers, so the HTML is the same for every visitor.
  const [signedIn, setSignedIn] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    let live = true
    probeProfile().then(p => { if (live) setSignedIn(p !== null) })
    return () => { live = false }
  }, [pathname])

  const closeSheet = useCallback(() => setSheet(false), [])
  const current = bottomNavCurrent(pathname, marketplace)
  const here = (entry: BottomNavEntry) => (current === entry ? 'page' as const : undefined)

  return (
    <>
      <div className="mk-bnav-space" aria-hidden="true" />
      <nav className="mk-bnav" aria-label="Main">
        <ul role="list">
          <li>
            <Link href="/" aria-current={here('home')}>
              <Home size={22} aria-hidden="true" /><span>Home</span>
            </Link>
          </li>
          <li>
            <button type="button" aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(true)}>
              <LayoutGrid size={22} aria-hidden="true" /><span>Categories</span>
            </button>
          </li>
          <li>
            {marketplace ? (
              <Link href="/shops" prefetch={false} aria-current={here('shops')}>
                <Store size={22} aria-hidden="true" /><span>Shops</span>
              </Link>
            ) : (
              <Link href="/deals" prefetch={false} aria-current={here('deals')}>
                <Zap size={22} aria-hidden="true" /><span>Deals</span>
              </Link>
            )}
          </li>
          <li>
            <Link href="/cart" prefetch={false} aria-current={here('cart')} aria-label={cartLabel(count)}>
              <ShoppingCart size={22} aria-hidden="true" /><span aria-hidden="true">Cart</span>
              {count > 0 && <span className="mk-cnt mk-bnav-cnt" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
            </Link>
          </li>
          <li>
            <Link href={accountHref(signedIn)} prefetch={false} aria-current={here('account')}>
              <User size={22} aria-hidden="true" /><span>Account</span>
            </Link>
          </li>
        </ul>
      </nav>
      <CategorySheet open={sheet} onClose={closeSheet} categories={categories} />
    </>
  )
}
