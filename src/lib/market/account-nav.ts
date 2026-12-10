// The account navigation of the Marketplace layout: today's nine entries of the /account list, in
// today's order, with "Followed shops" after Wishlist while other sellers' listings are live. The
// icon is a name the frame turns into a lucide icon. No imports, so the tests run on plain Node.

export interface AccountNavEntry { href: string; label: string; icon: string }

const TODAY: AccountNavEntry[] = [
  { href: '/account/orders', label: 'Orders', icon: 'package' },
  { href: '/account/subscriptions', label: 'Subscriptions', icon: 'repeat' },
  { href: '/account/invoices', label: 'Invoices', icon: 'file' },
  { href: '/account/addresses', label: 'Addresses', icon: 'pin' },
  { href: '/account/wishlist', label: 'Wishlist', icon: 'heart' },
  { href: '/account/store-credit', label: 'Store credit', icon: 'wallet' },
  { href: '/account/loyalty', label: 'Loyalty points', icon: 'sparkles' },
  { href: '/account/referrals', label: 'Referrals', icon: 'users' },
  { href: '/account/profile', label: 'Profile', icon: 'user' },
]

const FOLLOWING: AccountNavEntry = { href: '/account/following', label: 'Followed shops', icon: 'store' }

/**
 * The way to become a seller, shown after the account entries in every site mode. Not one of the
 * account's own pages, so it is never the current entry and accountNav leaves it out.
 */
export const REGISTER_SHOP: AccountNavEntry = { href: '/sell', label: 'Register your shop', icon: 'store' }

export function accountNav(marketplace: boolean): AccountNavEntry[] {
  const nav = TODAY.map(e => ({ ...e }))
  if (!marketplace) return nav
  const at = nav.findIndex(e => e.href === '/account/wishlist')
  nav.splice(at + 1, 0, { ...FOLLOWING })
  return nav
}

/** The entry this page belongs to (an order's own pages belong to Orders), or null. */
export function currentEntry(pathname: string | null | undefined, nav: AccountNavEntry[]): string | null {
  if (typeof pathname !== 'string' || !pathname) return null
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  for (const e of nav) {
    if (path === e.href || path.startsWith(`${e.href}/`)) return e.href
  }
  return null
}
