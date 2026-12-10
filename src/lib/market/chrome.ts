// The Marketplace chrome's small rules: which bottom-navigation entry is the current page, how
// the cart is named, where the account entry goes, the footer's three groups, and the pages
// whose footer is left off a phone. No imports, so the tests run on plain Node.

/** The bottom navigation's entries that can be the current page (Categories opens a sheet). */
export type BottomNavEntry = 'home' | 'shops' | 'deals' | 'cart' | 'account'

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/**
 * The entry for this path, or null. The third entry is Shops with the switch on (the shops list
 * and every store page) and Deals with it off.
 */
export function bottomNavCurrent(pathname: string | null | undefined, marketplace: boolean): BottomNavEntry | null {
  if (typeof pathname !== 'string' || !pathname) return null
  if (pathname === '/') return 'home'
  if (marketplace && (under(pathname, '/shops') || under(pathname, '/shop'))) return 'shops'
  if (!marketplace && under(pathname, '/deals')) return 'deals'
  if (under(pathname, '/cart')) return 'cart'
  if (under(pathname, '/account')) return 'account'
  return null
}

/** "Cart, 5 items": the name of every cart entry, read out with its count. */
export function cartLabel(count: number): string {
  const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  return `Cart, ${n} ${n === 1 ? 'item' : 'items'}`
}

/**
 * Where the account entry goes. Until the account probe answers (undefined) and when signed in,
 * the account; signed out, the sign-in page coming back to the account.
 */
export function accountHref(signedIn: boolean | undefined): string {
  return signedIn === false ? `/login?returnTo=${encodeURIComponent('/account')}` : '/account'
}

export interface FooterLink { href: string; label: string }
export interface FooterGroup { title: string; links: FooterLink[] }

/** How many categories the footer's Shop group names. */
export const FOOTER_CATEGORIES = 3

/**
 * Shop, Help, and the store's own group. Shops only while vendor listings are live (the spec's
 * default for question 3); "Register your shop" always, since sellers can apply and be approved
 * before their shops are public. `categories` come most products first.
 */
export function footerGroups({ siteName, categories, marketplace }: {
  siteName: string
  categories: readonly { slug: string; name: string }[]
  marketplace: boolean
}): FooterGroup[] {
  const shop: FooterLink[] = [
    { href: '/products', label: 'All products' },
    { href: '/deals', label: 'Deals' },
    ...(marketplace ? [{ href: '/shops', label: 'Shops' }] : []),
    ...categories.slice(0, FOOTER_CATEGORIES).map(c => ({
      href: `/products?category=${encodeURIComponent(c.slug)}`,
      label: c.name,
    })),
  ]
  const help: FooterLink[] = [
    { href: '/track-order', label: 'Track order' },
    { href: '/faq', label: 'FAQ' },
    { href: '/shipping-policy', label: 'Shipping policy' },
    { href: '/refund-policy', label: 'Refund policy' },
    { href: '/cancellation-policy', label: 'Cancellation policy' },
    { href: '/contact', label: 'Contact us' },
  ]
  const store: FooterLink[] = [
    { href: '/about', label: 'About' },
    { href: '/sell', label: 'Register your shop' },
    { href: '/privacy', label: 'Privacy' },
    { href: '/terms', label: 'Terms' },
  ]
  return [
    { title: 'Shop', links: shop },
    { title: 'Help', links: help },
    { title: siteName.trim() || 'About the store', links: store },
  ]
}

/** The cart and the checkout carry an action bar under 1024px, so the footer is left off there. */
export function hidesFooterOnPhone(pathname: string | null | undefined): boolean {
  if (typeof pathname !== 'string') return false
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return p === '/cart' || p === '/checkout'
}
