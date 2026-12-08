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
