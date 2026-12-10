// How one checkout becomes packages: grouping priced lines by seller, numbering them, the
// refusals taken only when a seller package exists, the client's copy of the packages, the
// checkout key, and a seller order's code and id. Pure and import-free (node --test runs it).

/** A group of lines that becomes one order. `key` is 'house' or the shop id. */
export interface Package<L> { key: string; shopId: string | null; shopName: string | null; lines: L[]; subtotal: number }

export interface Split<L> { house: Package<L> | null; vendor: Package<L>[] }

// The rounding priceOrderLines uses for its subtotal.
const roundRs = (n: number) => Math.round(n * 100) / 100
const sumOf = (lines: { price: number; quantity: number }[]) => roundRs(lines.reduce((s, l) => s + l.price * l.quantity, 0))

/**
 * Lines with no shop or a platform shop are the house package (both of the owner's shops are
 * one order today and stay one); every other shop is its own package, ordered by shop name
 * then id. With no seller line, `house.lines` is the very array passed in.
 */
export function planSplit<L extends { shopId: string | null; price: number; quantity: number }>(
  lines: L[],
  platformShopIds: string[],
  shopNames: Record<string, string>,
): Split<L> {
  const isHouse = (l: L) => l.shopId === null || platformShopIds.includes(l.shopId)
  if (lines.every(isHouse)) {
    return { house: lines.length ? { key: 'house', shopId: null, shopName: null, lines, subtotal: sumOf(lines) } : null, vendor: [] }
  }
  const houseLines: L[] = []
  const byShop = new Map<string, L[]>()
  for (const l of lines) {
    if (isHouse(l)) { houseLines.push(l); continue }
    const id = l.shopId as string
    const list = byShop.get(id)
    if (list) list.push(l)
    else byShop.set(id, [l])
  }
  const vendor: Package<L>[] = [...byShop].map(([shopId, shopLines]) => ({
    key: shopId, shopId, shopName: shopNames[shopId] ?? null, lines: shopLines, subtotal: sumOf(shopLines),
  }))
  vendor.sort((a, b) => {
    const an = a.shopName ?? '', bn = b.shopName ?? ''
    if (an !== bn) return an < bn ? -1 : 1
    return (a.shopId as string) < (b.shopId as string) ? -1 : (a.shopId as string) > (b.shopId as string) ? 1 : 0
  })
  return {
    house: houseLines.length ? { key: 'house', shopId: null, shopName: null, lines: houseLines, subtotal: sumOf(houseLines) } : null,
    vendor,
  }
}

/** Package numbers: the house package is 1 when present, then the sellers in order. */
export function numbered<L>(split: Split<L>): { pkg: Package<L>; packageNo: number; packageCount: number }[] {
  const all = split.house ? [split.house, ...split.vendor] : [...split.vendor]
  return all.map((pkg, i) => ({ pkg, packageNo: i + 1, packageCount: all.length }))
}

// Kept equal to shop-state's ITEM_UNAVAILABLE (split.test.mjs checks it): this file imports nothing.
const ITEM_UNAVAILABLE_TEXT = 'An item in your cart is no longer available. Please remove it and try again.'
export const VENDOR_ITEMS_NEED_UPDATE_TEXT = 'Some items are sold by other sellers and can be ordered on the website. Remove them to order the rest.'
export const VENDOR_COD_ONLY_TEXT = "Items from other sellers are cash on delivery. Choose cash on delivery, or check out Bala Pasa's items on their own to pay online."

/**
 * The refusals of a checkout that holds a seller package; null when there is none. A caller
 * without the marker gets today's sentence while checkout is off, and a sentence that sends
 * the customer to the website while it is on (no app can check out seller items yet).
 */
export function splitRefusal(i: { vendorPackages: number; clientSplit: boolean; checkout: boolean; paymentMethod: string }):
  null | { status: 409; code?: string; error: string } {
  if (i.vendorPackages <= 0) return null
  if (!i.checkout) return { status: 409, error: ITEM_UNAVAILABLE_TEXT }
  if (!i.clientSplit) return { status: 409, code: 'VENDOR_ITEMS_NEED_UPDATE', error: VENDOR_ITEMS_NEED_UPDATE_TEXT }
  if (i.paymentMethod !== 'COD') return { status: 409, code: 'VENDOR_COD_ONLY', error: VENDOR_COD_ONLY_TEXT }
  return null
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * Whether the packages the page showed are the server's: every seller package by shop, with
 * the same charge and total, none missing and none extra; the house total within Rs 1, like
 * PRICE_CHANGED. A missing house total matches only when there is no house package.
 */
export function samePackages(
  sent: unknown,
  computed: { houseTotal: number | null; vendor: { shopId: string; deliveryCharge: number; total: number }[] },
): boolean {
  if (!sent || typeof sent !== 'object') return false
  const s = sent as { houseTotal?: unknown; vendor?: unknown }
  if (computed.houseTotal === null) {
    if (s.houseTotal !== null && s.houseTotal !== undefined) return false
  } else if (!isNum(s.houseTotal) || Math.abs(s.houseTotal - computed.houseTotal) > 1) {
    return false
  }
  if (!Array.isArray(s.vendor) || s.vendor.length !== computed.vendor.length) return false
  const seen = new Set<string>()
  for (const raw of s.vendor as unknown[]) {
    if (!raw || typeof raw !== 'object') return false
    const v = raw as { shopId?: unknown; deliveryCharge?: unknown; total?: unknown }
    if (typeof v.shopId !== 'string' || seen.has(v.shopId)) return false
    seen.add(v.shopId)
    const c = computed.vendor.find(x => x.shopId === v.shopId)
    if (!c || !isNum(v.deliveryCharge) || !isNum(v.total)) return false
    if (v.deliveryCharge !== c.deliveryCharge || v.total !== c.total) return false
  }
  return true
}

/** A checkout key the browser made: 16 to 64 characters of letters, digits, '_' and '-'. */
export function validCheckoutKey(raw: unknown): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(raw) ? raw : null
}

/** A seller order code's prefix: the store's base, 'S', and the first four letters or digits of the shop's slug. */
export function vendorOrderPrefix(base: string, shopSlug: string): string {
  return base + 'S' + shopSlug.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase()
}

/** 32 characters with no look-alikes: no 0, 1, I or O. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/**
 * A seller order's code: the prefix, a dash and six random characters. Never a counter, which
 * would let anyone walk a shop's orders and count its sales. 256 is a multiple of 32, so
 * taking each byte modulo 32 is unbiased.
 */
export function vendorOrderCode(prefix: string, random: (n: number) => Uint8Array): string {
  const bytes = random(6)
  let out = ''
  for (let i = 0; i < 6; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  return `${prefix}-${out}`
}

/** A seller package's order id, derived from the checkout key so a repeat collides on the primary key. */
export function vendorOrderId(checkoutKey: string, shopId: string, sha256Hex: (s: string) => string): string {
  return 'vo_' + sha256Hex(`${checkoutKey}:${shopId}`).slice(0, 24)
}

/**
 * What was ordered and by which phone, whatever the order of the lines. Needs no pricing. A line
 * from a store offer adds `|<offerId>`; a line without one is the text it always was, so hashes
 * stored before offers still match a replay.
 */
export function cartHash(
  lines: { id: string; variantId?: string | null; quantity: number; offerId?: string | null }[],
  phoneDigits: string,
  sha256Hex: (s: string) => string,
): string {
  const parts = lines.map(l => `${String(l.id)}|${l.variantId ? String(l.variantId) : ''}|${Number(l.quantity)}${l.offerId ? `|${String(l.offerId)}` : ''}`).sort()
  return sha256Hex(`${phoneDigits}\n${parts.join('\n')}`)
}

/** RETURNS_LINE: who answers for a seller's item. */
export function returnsLine(shopName: string): string {
  return `Sold and delivered by ${shopName}. Returns and problems with this item are handled by ${shopName}, not Bala Pasa.`
}

/** A phone's last ten digits, so '+977 98…', '0097798…' and '98-…' are one phone (as buyerKeyOf counts them). */
export function phoneDigits(phone: unknown): string {
  return (typeof phone === 'string' ? phone : '').replace(/\D/g, '').slice(-10)
}

/** One order already placed with a checkout key, as the first answer listed it. shopId null: the house order. */
export interface PlacedPackage {
  orderId: string; orderCode: string | null; shopId: string | null; shopName: string | null
  packageNo: number; packageCount: number; deliveryCharge: number; total: number
}

/** A row of the replay read: orders LEFT JOIN vendor_orders (cart_hash) LEFT JOIN shops (shop_name). */
export interface ReplayRow {
  id: string; order_code: string | null; shop_id: string | null; shop_name: string | null
  package_no: number | null; package_count: number | null; delivery_charge: number; total: number
  phone: string | null; cart_hash: string | null
}

/**
 * What a checkout key already placed. No rows: nothing. Every row on the request's phone and
 * every seller row on the request's cart: the first answer again, house order included. Anything
 * else (another phone, another cart, or no seller row at all) is a reused key, never a false
 * "placed".
 */
export function replayOf(rows: ReplayRow[], digits: string, hash: string): null | { placed: PlacedPackage[] } | { reused: true } {
  if (rows.length === 0) return null
  const seller = rows.filter(r => r.shop_id !== null)
  const same = !!digits
    && seller.length > 0
    && rows.every(r => phoneDigits(r.phone) === digits)
    && seller.every(r => r.cart_hash === hash)
  if (!same) return { reused: true }
  const placed = rows.map(r => ({
    orderId: r.id,
    orderCode: r.order_code ?? null,
    shopId: r.shop_id ?? null,
    shopName: r.shop_name ?? null,
    packageNo: Number(r.package_no ?? 0),
    packageCount: Number(r.package_count ?? rows.length),
    deliveryCharge: Number(r.delivery_charge),
    total: Number(r.total),
  }))
  placed.sort((a, b) => a.packageNo - b.packageNo)
  return { placed }
}

/** The house package's final total against the page's `packages.houseTotal`: within Rs 1, like PRICE_CHANGED. */
export function houseTotalChanged(sent: unknown, serverTotal: number): boolean {
  const t = sent && typeof sent === 'object' ? (sent as { houseTotal?: unknown }).houseTotal : undefined
  return !(typeof t === 'number' && Number.isFinite(t) && Math.abs(t - serverTotal) <= 1)
}
