/**
 * Every customer-facing route of the storefront: the checklist of the Marketplace look.
 *
 * One entry for each page.tsx under src/app/(shop), plus the not-found page. A test holds the
 * list to the disk in both directions, so a page added later cannot be forgotten by the sweep.
 *
 *   needs   what must be true for the route to exist for a visitor:
 *             none      always there
 *             customer  a signed-in customer (the middleware sends anyone else to /login)
 *             switch    the marketplace switch, VENDOR_LISTINGS_LIVE (404 without it)
 *             checkout  piece 4's checkout being live
 *           Every /account page needs a signed-in customer whatever else it needs:
 *           /account/following says `switch` and is still left out for a visitor.
 *   states  what must be opened besides the plain page, from the spec's "States" lines.
 *   phase   A: finished in Phase A. B: has a second form that waits for piece 4 (cart groups,
 *           checkout packages, orders grouped by checkout).
 *
 * No imports but node:, no database: safe to import from a test.
 */
import fs from 'node:fs'
import path from 'node:path'

/** An address no route answers: how the not-found page is opened. */
export const NOT_FOUND_PATH = '/this-page-does-not-exist'

const r = (routePath, name, needs, states, phase = 'A') => ({ path: routePath, name, needs, states, phase })

export const ROUTES = [
  r('/', 'home', 'none', ['signed-out', 'signed-in', 'no-deal', 'no-sale', 'switch-off', 'welcome-hidden']),
  r('/products', 'results', 'none', ['all', 'category', 'search', 'filtered', 'sorted', 'page-2', 'no-results', 'no-results-shop-matches']),
  r('/products/[slug]', 'product', 'none', ['plain', 'variants', 'on-sale', 'sold-out', 'closed-shop']),
  r('/deals', 'deals', 'none', ['filled', 'empty']),
  r('/shops', 'shops', 'switch', ['all', 'search', 'no-match', 'signed-out']),
  r('/shop/[slug]', 'store', 'switch', ['front', 'catalogue', 'collections', 'deals', 'closed', 'empty']),
  r('/cart', 'cart', 'none', ['empty', 'filled'], 'B'),
  r('/checkout', 'checkout', 'none', ['guest', 'signed-in', 'empty-cart', 'error'], 'B'),
  r('/checkout/success', 'checkout-success', 'none', ['placed']),
  r('/checkout/success/[orderId]', 'checkout-success-order', 'none', ['placed', 'unknown-order']),
  r('/checkout/placed/[checkoutId]', 'checkout-placed', 'checkout', ['one-order', 'several-orders', 'unknown-checkout'], 'B'),
  r('/checkout/failed', 'checkout-failed', 'none', ['failed']),
  r('/checkout/verify', 'checkout-verify', 'none', ['waiting', 'notice']),
  r('/login', 'login', 'none', ['plain', 'sent-by-action', 'error']),
  r('/register', 'register', 'none', ['plain', 'error']),
  r('/reset-password', 'reset-password', 'none', ['request', 'sent', 'new-password', 'error']),
  r('/account', 'account', 'customer', ['filled', 'no-orders']),
  r('/account/orders', 'account-orders', 'customer', ['filled', 'empty', 'cancelled-order'], 'B'),
  r('/account/orders/[id]', 'account-order', 'customer', ['placed', 'shipped', 'delivered', 'cancelled', 'unknown-order'], 'B'),
  r('/account/orders/[id]/edit-address', 'account-order-edit-address', 'customer', ['editable', 'too-late']),
  r('/account/orders/[id]/return', 'account-order-return', 'customer', ['allowed', 'not-allowed']),
  r('/account/wishlist', 'account-wishlist', 'customer', ['filled', 'empty', 'closed-shop']),
  r('/account/following', 'account-following', 'switch', ['filled', 'empty', 'closed-shop']),
  r('/account/profile', 'account-profile', 'customer', ['filled', 'error']),
  r('/account/addresses', 'account-addresses', 'customer', ['filled', 'empty']),
  r('/account/invoices', 'account-invoices', 'customer', ['filled', 'empty']),
  r('/account/loyalty', 'account-loyalty', 'customer', ['filled', 'empty']),
  r('/account/store-credit', 'account-store-credit', 'customer', ['filled', 'empty']),
  r('/account/referrals', 'account-referrals', 'customer', ['filled', 'empty']),
  r('/account/subscriptions', 'account-subscriptions', 'customer', ['filled', 'empty']),
  r('/account/setup', 'account-setup', 'customer', ['plain', 'error']),
  r('/track-order', 'track-order', 'none', ['lookup', 'found', 'not-found']),
  r('/sell', 'sell', 'none', ['plain', 'sent', 'error']),
  r('/invite/[token]', 'invite', 'none', ['valid', 'used-or-unknown']),
  r('/follow', 'follow', 'none', ['plain']),
  r('/about', 'about', 'none', ['plain']),
  r('/contact', 'contact', 'none', ['plain', 'sent', 'error']),
  r('/faq', 'faq', 'none', ['plain', 'open-row']),
  r('/privacy', 'privacy', 'none', ['plain']),
  r('/terms', 'terms', 'none', ['plain']),
  r('/refund-policy', 'refund-policy', 'none', ['plain']),
  r('/shipping-policy', 'shipping-policy', 'none', ['plain']),
  r('/cancellation-policy', 'cancellation-policy', 'none', ['plain']),
  r(NOT_FOUND_PATH, 'not-found', 'none', ['plain', 'switch-off']),
]

/**
 * What stands in for each [param] when the caller names nothing else. They are the rows the
 * look seed creates (scripts/look/seed-look.mjs); `shop` is the seed shop of
 * scripts/vendor/seed-catalog.mjs. Pass `picks` to open something else.
 */
export const SAMPLE_PICKS = {
  slug: 'seed-look-plain',
  shop: 'seed-gadget-house',
  id: 'seed-look-order-1',
  orderId: 'seed-look-order-1',
  // The invite page accepts only a 64-hex token; this is sha256('seed-look-invite'), made by seed-look.mjs.
  token: '80f618aef94553425aeeeb5e4a5d9ea4a8fc66630710a385d176d0190a6017d1',
  checkoutId: 'seed-look-checkout-1',
}

const needsCustomer = route => route.needs === 'customer' || route.path === '/account' || route.path.startsWith('/account/')

function concrete(route, picks) {
  return route.path.replace(/\[([^\]]+)\]/g, (_, param) => {
    // /shop/[slug] and /products/[slug] share a parameter name and not a value.
    const key = param === 'slug' && route.path.startsWith('/shop/') ? 'shop' : param
    const value = picks[key]
    if (value == null || value === '') throw new Error(`no value for [${param}] of ${route.path}`)
    return encodeURIComponent(String(value))
  })
}

/**
 * The routes that exist in that situation, each with a concrete path:
 * → [{ route, path, name, needs, states, phase }], `route` being the pattern as listed.
 */
export function routesFor({ switchOn, signedIn, checkoutLive }, { routes = ROUTES, picks = {} } = {}) {
  const values = { ...SAMPLE_PICKS, ...picks }
  return routes
    .filter(route => switchOn || route.needs !== 'switch')
    .filter(route => checkoutLive || route.needs !== 'checkout')
    .filter(route => signedIn || !needsCustomer(route))
    .map(route => ({ ...route, route: route.path, path: concrete(route, values) }))
}

/** Every page.tsx under `dir` (src/app/(shop)), as route paths: '/', '/account/orders/[id]', ... */
export function pageFiles(dir) {
  const found = []
  const walk = (folder, segments) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        // A (group) folder is not part of the address.
        const group = /^\(.*\)$/.test(entry.name)
        walk(path.join(folder, entry.name), group ? segments : [...segments, entry.name])
      } else if (entry.name === 'page.tsx') {
        found.push('/' + segments.join('/'))
      }
    }
  }
  walk(dir, [])
  return found.sort()
}
