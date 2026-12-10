// Which products the home page's banner hero shows, and in what order.
//
// The deal of the day leads (only while its sale is live), then products with a live sale, then
// the most popular ones. A product is shown once, a sold-out one never, and the list stops at
// `take`. The reads are in hero-picks.ts; this file is the rule alone.
//
// No imports: the rule is tested with plain objects (hero-picks-rules.test.mjs).

export interface HeroPickInput {
  id: string
  price: number
  salePrice: number | null
  salePriceStartsAt?: Date | string | null
  salePriceExpiresAt?: Date | string | null
  stock: number
  trackInventory?: boolean | null
}

const toDate = (d: Date | string | null | undefined): Date | null =>
  !d ? null : d instanceof Date ? d : new Date(d)

/** The same answer as isSaleLive in src/lib/sale-status.ts: a lower price, started, not ended. */
export function heroSaleLive(p: HeroPickInput, now: Date): boolean {
  if (p.salePrice == null || p.salePrice >= p.price) return false
  const starts = toDate(p.salePriceStartsAt)
  const ends = toDate(p.salePriceExpiresAt)
  if (ends && ends <= now) return false
  if (starts && starts > now) return false
  return true
}

/** The same answer as isSoldOut in src/lib/stock.ts: stock is tracked and has run out. */
const soldOut = (p: HeroPickInput) => p.trackInventory !== false && p.stock <= 0

/**
 * The hero's products in order. `sales` and `popular` keep the order they were given in. A
 * product whose sale is not live at `now` is not a sale here: it is left out of the first two
 * groups and can still appear as a popular product.
 */
export function orderHeroPicks<T extends HeroPickInput>(
  input: { deal?: T | null; sales?: readonly T[]; popular?: readonly T[] },
  opts: { now: Date; take: number },
): T[] {
  const take = Math.max(0, Math.floor(opts.take))
  const out: T[] = []
  const seen = new Set<string>()
  const add = (p: T) => {
    if (out.length >= take || seen.has(p.id) || soldOut(p)) return
    seen.add(p.id)
    out.push(p)
  }
  if (input.deal && heroSaleLive(input.deal, opts.now)) add(input.deal)
  for (const p of input.sales ?? []) if (heroSaleLive(p, opts.now)) add(p)
  for (const p of input.popular ?? []) add(p)
  return out
}

// ── The spotlight banner (Marketplace home page) ─────────────────────────────
//
// Featured products on a live sale, then other featured products (both in the order given: ranked),
// then other products on a live sale by the biggest saving in rupees. Never `excludeId` (the deal of
// the day shown beside the banner), a sold-out product, one with no picture, or a product twice.
// With the marketplace on, one product per seller shop; the house shop and products with no shop
// are not limited.

export interface SpotlightPickInput extends HeroPickInput {
  shopId: string | null
  images: string[]
}

export type SpotlightPick<T> = { product: T; label: 'On sale' | 'Featured' }

export function orderSpotlight<T extends SpotlightPickInput>(
  input: { featured: readonly T[]; sales: readonly T[] },
  opts: { now: Date; take: number; excludeId?: string | null; marketplace: boolean; houseShopId: string | null },
): SpotlightPick<T>[] {
  const take = Math.max(0, Math.floor(opts.take))
  const out: SpotlightPick<T>[] = []
  const seen = new Set<string>()
  const shops = new Set<string>()
  const live = (p: T) => heroSaleLive(p, opts.now)
  const add = (p: T) => {
    if (out.length >= take || seen.has(p.id) || p.id === opts.excludeId || soldOut(p) || p.images.length === 0) return
    const capped = opts.marketplace && p.shopId !== null && p.shopId !== opts.houseShopId
    if (capped && shops.has(p.shopId as string)) return
    seen.add(p.id)
    if (capped) shops.add(p.shopId as string)
    out.push({ product: p, label: live(p) ? 'On sale' : 'Featured' })
  }
  for (const p of input.featured) if (live(p)) add(p)
  for (const p of input.featured) if (!live(p)) add(p)
  const saving = (p: T) => p.price - (p.salePrice ?? p.price)
  const sales = input.sales.filter(live).map((p, i) => ({ p, i }))
  sales.sort((a, b) => saving(b.p) - saving(a.p) || a.i - b.i)
  for (const { p } of sales) add(p)
  return out
}
