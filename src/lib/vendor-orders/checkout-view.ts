// What the website's cart and checkout decide about sellers: grouping the cart by seller, which
// lines are Bala Pasa's package, the package summary's rows, the pay line, the button's words and
// the checkout key. Pure and import-free (checkout-view.test.mjs runs it with node --test).

/** The fields of a cart line these rules read. CartContext's CartItem has them all. */
export interface CartLine {
  id: string
  variantId?: string | null
  name: string
  price: number
  salePrice?: number | null
  quantity: number
  /** Set only on a line bought from another store's offer. */
  offerId?: string | null
}

/**
 * Which seller a line is bought from, as the quote names it: the product id, with '@' and the
 * offer id for a line from another store's offer. The same product can be in the cart twice, once
 * from its own shop and once from an offer, and the two are in different packages and can be
 * blocked apart; the variant is left out because every option of one product from one seller is
 * in the same package (and an older line without a variant is matched by the server to one).
 */
export function sellerLineKey(i: { id: string; offerId?: string | null }): string {
  return i.offerId ? `${i.id}@${i.offerId}` : i.id
}

/** A quote package's membership: its `lineKeys`, or for an answer without them its product ids. */
type PackageRef = { itemIds: string[]; lineKeys?: string[] }
function inPackage(p: PackageRef): (i: { id: string; offerId?: string | null }) => boolean {
  if (p.lineKeys) { const keys = new Set(p.lineKeys); return i => keys.has(sellerLineKey(i)) }
  const ids = new Set(p.itemIds)
  return i => ids.has(i.id)
}

/** The cart lines of one quote package. */
export function packageItems<T extends { id: string; offerId?: string | null }>(items: T[], pkg: PackageRef | undefined | null): T[] {
  if (!pkg) return []
  const has = inPackage(pkg)
  return items.filter(has)
}

/** One row of the summary's "cannot be ordered" list, with the cart lines its Remove button takes out. */
export interface BlockedRow { id: string; name: string; message: string; lines: string[] }

/**
 * The quote's blocked entries as rows. An entry with an offer id names only that offer's lines; one
 * without names only the lines bought from the product's own shop, so removing it never takes out
 * the same product bought from another store that is open. `lineKey` is the cart's own key
 * (cartLineKey), so the page can remove exactly those lines.
 */
export function blockedRows<T extends { id: string; name: string; offerId?: string | null }>(
  blocked: { id: string; shopName: string | null; message: string; offerId?: string }[],
  items: T[],
  lineKey: (i: T) => string,
): BlockedRow[] {
  const rows = new Map<string, BlockedRow>()
  for (const b of blocked) {
    const id = sellerLineKey(b)
    if (rows.has(id)) continue
    const lines = items.filter(i => sellerLineKey(i) === id)
    rows.set(id, { id, name: lines[0]?.name ?? (b.shopName ?? 'An item'), message: b.message, lines: lines.map(lineKey) })
  }
  return [...rows.values()]
}

/** A cart-flags `validity` entry, as the server answers a caller that sends `split: 1`. */
export interface LineValidity {
  shop?: { id: string; name: string; slug: string } | null
  active: boolean
  reason?: string
  shopName?: string
}

export interface CartGroup<T> {
  /** 'house', or the shop's id. */
  key: string
  /** null for Bala Pasa's own items. */
  shopName: string | null
  slug: string | null
  items: T[]
  /** The shop's notice when its items cannot be ordered now (closed, busy, not open). */
  notice: string | null
  /** True when the shop is not selling on the website at all (piece 3's 'not-open'). */
  notOpen: boolean
}

// Kept equal to shop-state's cartNotice and ORDERING_NOT_OPEN (checkout-view.test.mjs checks
// it): this file imports nothing.
const ORDERING_NOT_OPEN = 'Ordering from this shop has not opened yet.'
const label = (name: string | null | undefined) => (name ? name : 'This shop')
function noticeOf(v: LineValidity | undefined): string | null {
  if (!v) return null
  if (v.reason === 'closed') return `${label(v.shopName)} is not taking orders today. Keep it in your cart for tomorrow, or remove it to check out the rest.`
  if (v.reason === 'busy') return `${label(v.shopName)} is not taking orders right now. Remove its items to check out the rest, or try again later.`
  if (v.reason === 'not-open') return ORDERING_NOT_OPEN
  return null
}

/**
 * The cart by seller: Bala Pasa's items first, then each seller by name. Who sells a line is
 * what the server says now (`validity[id].shop`), never anything the browser stored; a line the
 * server has not described yet is Bala Pasa's, so the page draws today's cart until it answers.
 */
export function groupCart<T extends { id: string }>(items: T[], validity: Record<string, LineValidity>): CartGroup<T>[] {
  const house: T[] = []
  const sellers = new Map<string, CartGroup<T>>()
  for (const item of items) {
    const v = validity[item.id]
    const shop = v?.shop ?? null
    if (!shop) { house.push(item); continue }
    let g = sellers.get(shop.id)
    if (!g) {
      g = { key: shop.id, shopName: shop.name, slug: shop.slug, items: [], notice: null, notOpen: false }
      sellers.set(shop.id, g)
    }
    g.items.push(item)
    const notice = noticeOf(v)
    if (notice && !g.notice) g.notice = notice
    if (v?.reason === 'not-open') g.notOpen = true
  }
  const rest = [...sellers.values()].sort((a, b) => {
    const an = (a.shopName ?? '').toLowerCase(), bn = (b.shopName ?? '').toLowerCase()
    if (an !== bn) return an < bn ? -1 : 1
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  })
  const out: CartGroup<T>[] = []
  if (house.length) out.push({ key: 'house', shopName: null, slug: null, items: house, notice: null, notOpen: false })
  return [...out, ...rest]
}

/**
 * Whether the cart holds an item of a shop that sells on the website. A shop that does not sell
 * here yet ('not-open') does not count: such a cart is drawn exactly as piece 3 draws it.
 */
export function hasSellerItems(groups: { slug: string | null; items: unknown[]; notOpen?: boolean }[]): boolean {
  return groups.some(g => g.slug !== null && g.items.length > 0 && !g.notOpen)
}

/**
 * The lines of Bala Pasa's package, which every house figure of the checkout is measured on.
 * With no quote, or a quote with neither a seller package nor a blocked line, it is the very
 * array passed in. `hasSeller` is whether a seller's package will be placed.
 */
export function houseSelection<T extends { id: string; variantId?: string | null; offerId?: string | null }>(
  items: T[],
  quote: { packages: ({ key: string } & PackageRef)[]; blocked?: { id: string }[] } | null,
): { houseItems: T[]; hasSeller: boolean } {
  const hasSeller = !!quote && quote.packages.some(p => p.key !== 'house')
  if (!quote || (!hasSeller && !(quote.blocked && quote.blocked.length))) return { houseItems: items, hasSeller: false }
  return { houseItems: packageItems(items, quote.packages.find(p => p.key === 'house')), hasSeller }
}

/** One package of POST /api/checkout/quote. */
export interface QuotePackage {
  key: string
  packageNo: number
  packageCount: number
  shop: { id: string; name: string; slug: string } | null
  itemIds: string[]
  /** The package's lines by sellerLineKey: a product bought from another store's offer is told apart. */
  lineKeys?: string[]
  subtotal: number
  deliveryCharge: number | null
  freeDeliveryOver: number | null
  total: number | null
  cashOnDelivery: boolean
  returnsLine: string | null
}

export interface SummaryPackage {
  key: string
  shopId: string | null
  /** 'Package 2 of 3 · Sold by Gadget House'. */
  title: string
  /** 'Package 2 of 3'. */
  head: string
  /** The seller's name, or the house's. */
  name: string
  slug: string | null
  units: number
  subtotal: number
  /** null while unknown (no address yet, or the house delivery option not chosen). */
  deliveryCharge: number | null
  /** The seller's free-delivery level when the charge is 0 because of it. */
  freeOver: number | null
  total: number | null
  /** The seller's returns sentence; null for Bala Pasa's package. */
  returnsLine: string | null
}

/**
 * The checkout's package summary. Bala Pasa's package takes the figures the page computed for it
 * (its delivery option, coupon and credits); a seller's package takes the quote's, verbatim.
 */
export function summaryPackages<T extends { id: string; quantity: number; offerId?: string | null }>(
  packages: QuotePackage[],
  items: T[],
  siteName: string,
  house: { deliveryCharge: number | null; total: number | null },
): SummaryPackage[] {
  return packages.map(p => {
    const units = packageItems(items, p).reduce((s, i) => s + i.quantity, 0)
    const head = `Package ${p.packageNo} of ${p.packageCount}`
    if (!p.shop) {
      return {
        key: p.key, shopId: null, title: `${head} · ${siteName}`, head, name: siteName, slug: null, units, subtotal: p.subtotal,
        deliveryCharge: house.deliveryCharge, freeOver: null, total: house.total, returnsLine: null,
      }
    }
    const free = p.deliveryCharge === 0 && p.freeDeliveryOver !== null && p.subtotal >= p.freeDeliveryOver
    return {
      key: p.key, shopId: p.shop.id, title: `${head} · Sold by ${p.shop.name}`, head, name: p.shop.name, slug: p.shop.slug, units, subtotal: p.subtotal,
      deliveryCharge: p.deliveryCharge, freeOver: free ? p.freeDeliveryOver : null, total: p.total, returnsLine: p.returnsLine,
    }
  })
}

/** An amount as the site writes it everywhere (formatPrice): 'NPR 1,200'. */
export function money(n: number): string {
  return `NPR ${Math.round(n).toLocaleString('en-US')}`
}

/** 'NPR 1,200 + NPR 570 + NPR 2,400': Bala Pasa's package first, then each seller's. */
export function payLine(packages: { total: number | null }[], houseTotal: number | null): string {
  const all = [...(houseTotal === null ? [] : [houseTotal]), ...packages.map(p => p.total)]
  return all.map(t => (t === null ? 'to be confirmed' : money(t))).join(' + ')
}

/** 'Place order' for one package, 'Place 3 orders' otherwise. */
export function placeLabel(count: number): string {
  return count <= 1 ? 'Place order' : `Place ${count} orders`
}

/**
 * A checkout key: 16 to 64 letters, digits, '_' and '-' (validCheckoutKey). `random` gives any
 * random text, such as crypto.randomUUID(); other characters are dropped and it is called again
 * until the key is long enough.
 */
export function newCheckoutKey(random: () => string): string {
  let key = ''
  for (let i = 0; i < 16 && key.length < 32; i++) key += random().replace(/[^A-Za-z0-9_-]/g, '')
  if (key.length < 16) throw new Error('The random source gave too little text for a checkout key.')
  return key.slice(0, 64)
}

/** The house package's name, as the shared sentences (RETURNS_LINE and the rest) write it. */
export const HOUSE_NAME = 'Bala Pasa'

/** An order card's extra line: 'Package 2 of 3 · Sold by Gadget House'. Null for an order of no split checkout. */
export function packageLineText(o: { packageNo?: number | null; packageCount?: number | null; shopId?: string | null; shopName?: string | null }): string | null {
  if (o.packageNo == null) return null
  const head = `Package ${o.packageNo} of ${o.packageCount ?? o.packageNo}`
  return o.shopId ? `${head} · Sold by ${o.shopName || 'the seller'}` : `${head} · ${HOUSE_NAME}`
}

/** The words of the payment section while a seller's package is in the checkout. */
export const COD_ONLY_LINE = "This checkout is cash on delivery. To pay online, check out Bala Pasa's items on their own."
/** Under the pay line. */
export const CREDITS_LINE = "Coupons, gift cards and store credit apply to Bala Pasa's package. Items from other sellers are cash on delivery."
/** Under the grouped cart. */
export const PACKAGES_FOOTNOTE = 'Each seller sends their own package. Delivery is charged per package and shown at checkout.'
/** Beside the fresh figures after a 409 PACKAGES_CHANGED. */
export const AMOUNTS_UPDATED = 'The amounts were updated. Please check and confirm again.'
/** After a 409 CHECKOUT_KEY_REUSED: the page has made a new key. */
export const CONFIRM_AGAIN = 'Your cart changed since this checkout started. Please check your order and confirm again.'
/** The placed page. */
export const KEEP_CODES = 'Keep these order codes: you need one to track or cancel an order without signing in.'
export const SELLER_RETURNS_NOTE = 'Items from other sellers: returns and problems are handled by the seller, not Bala Pasa.'
export const EACH_PACKAGE = 'Each package is delivered and paid for separately. Track them under My orders.'
