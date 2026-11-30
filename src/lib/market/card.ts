// The Marketplace product card's rules, with no imports (card.test.mjs). Nothing here reads the
// clock: a card's HTML is cached for minutes, so the price it carries is the one the server sent,
// and it changes to the regular price only when the card's own timer says the sale is over
// (`ended`, set from Countdown's onEnd in an effect).

export interface CardBadge { kind: 'out' | 'off' | 'new' | 'rank'; text: string }

/** Sold out, as src/lib/stock.ts says it: only a tracked stock that has run out. */
const soldOut = (p: { stock: number; trackInventory?: boolean }) => p.trackInventory !== false && p.stock <= 0

/** A sale price that is a real reduction. */
const onSale = (p: { price: number; salePrice?: number | null }): p is { price: number; salePrice: number } =>
  typeof p.salePrice === 'number' && Number.isFinite(p.salePrice) && p.salePrice >= 0 && p.salePrice < p.price

/**
 * One badge at most: the rank (1 to 5, the trending row's real top five) replaces it; otherwise
 * "Sold out", then the share off (rounded as discountPercent rounds it, so the card and the
 * product page agree; under one percent there is none), then "New".
 */
export function cardBadge(
  p: { stock: number; trackInventory?: boolean; price: number; salePrice?: number | null; isNew?: boolean },
  rank?: number,
): CardBadge | null {
  if (typeof rank === 'number' && Number.isInteger(rank) && rank >= 1 && rank <= 5) return { kind: 'rank', text: String(rank) }
  if (soldOut(p)) return { kind: 'out', text: 'Sold out' }
  if (onSale(p) && p.price > 0) {
    const share = ((p.price - p.salePrice) / p.price) * 100
    if (share >= 1) return { kind: 'off', text: `${Math.round(share)}% off` }
  }
  if (p.isNew) return { kind: 'new', text: 'New' }
  return null
}

/**
 * The price a card shows. `ended` is false on the server and on the first render in the browser,
 * so the card shows what it was given; it is true only once the card's timer has reached zero.
 * `endsAt` is the sale's end in milliseconds, or null when there is no timer to show.
 */
export function shownPrice(
  p: { price: number; salePrice?: number | null; saleEndsAt?: string | null },
  ended: boolean,
): { price: number; was: number | null; endsAt: number | null } {
  const endsAt = p.saleEndsAt
  if (!onSale(p) || ended) return { price: p.price, was: null, endsAt: null }
  const end = typeof endsAt === 'string' ? Date.parse(endsAt) : NaN
  return { price: p.salePrice, was: p.price, endsAt: Number.isFinite(end) ? end : null }
}

/**
 * Once a card's timer has ended, the old price it showed beside the sale price, whose room the
 * price line keeps (drawn invisible) so the card's height does not change; null otherwise.
 */
export function heldPrice(
  p: { price: number; salePrice?: number | null; saleEndsAt?: string | null },
  ended: boolean,
): number | null {
  const ends = p.saleEndsAt
  if (!ended || typeof ends !== 'string' || !Number.isFinite(Date.parse(ends)) || !onSale(p)) return null
  return p.price
}

/** Whether the card draws its add button: not for a sold-out product, nor one that cannot be ordered. */
export function canAdd(p: { stock: number; trackInventory?: boolean; canOrder?: false }): boolean {
  return p.canOrder !== false && !soldOut(p)
}
