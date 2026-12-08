import type { AbandonedCartItem } from '@/lib/emails/types'

// The pure half of the abandoned-cart reminder: reading a stored cart and choosing the lines a
// reminder may name. No value imports, so node --test runs it as it is.

export type CartLine = AbandonedCartItem & { id: string | null }

/**
 * Cart items as /api/cart/abandon stored them. The checkout sends each line's product id; carts
 * stored before it did carry none, and their lines come back with id null.
 */
export function parseCartItems(json: string): CartLine[] {
  try {
    const raw = JSON.parse(json) as Array<Record<string, unknown>>
    if (!Array.isArray(raw)) return []
    return raw.map(i => ({
      id:       typeof i.id === 'string' && i.id ? i.id : null,
      name:     String(i.name ?? 'Item'),
      quantity: Number(i.quantity ?? 1),
      price:    Number(i.price ?? 0),
      image:    typeof i.image === 'string' ? i.image : undefined,
    }))
  } catch {
    return []
  }
}

/**
 * The products a reminder may name: of the visible ones, those whose shop can be ordered from now.
 * `blockOf` is the scope's answer for a shop (null = it can be ordered from); a shop that is
 * closed or not selling gives a reason, and its products are left out like hidden ones.
 */
export function orderableIds(
  products: ReadonlyArray<{ id: string; shopId: string | null }>,
  blockOf: (shopId: string | null) => unknown,
): Set<string> {
  return new Set(products.filter(p => blockOf(p.shopId) === null).map(p => p.id))
}

/**
 * The products whose shop is only closed for now (its daily limit, a holiday, maintenance, a busy
 * seller): `blockOf` answers 'closed'. They come back, so a cart waiting on them is not finished.
 */
export function waitingIds(
  products: ReadonlyArray<{ id: string; shopId: string | null }>,
  blockOf: (shopId: string | null) => unknown,
): Set<string> {
  return new Set(products.filter(p => blockOf(p.shopId) === 'closed').map(p => p.id))
}

/**
 * What to do with one cart. `items` are the lines to name (empty = send nothing). `mark` says
 * whether the cart is finished (`reminded`): yes when a reminder goes out, and yes when every line
 * is gone for good (hidden or blocked products). A cart with nothing to name now but a line whose
 * shop is only closed for now is left unmarked, so the first run after the shop reopens reminds it.
 */
export function cartDecision(
  lines: CartLine[], orderable: ReadonlySet<string>, waiting: ReadonlySet<string>,
  /** When this cart was last saved (cartSavedAt), and now: a cart does not wait for a closed shop for ever. */
  age?: { savedAt: Date; now: Date },
): { items: AbandonedCartItem[]; mark: boolean } {
  const items = remindableLines(lines, orderable)
  if (items.length > 0) return { items, mark: true }
  // Older than the limit: finished without a reminder, whatever its shop does later.
  if (age && age.now.getTime() - age.savedAt.getTime() > CART_WAIT_DAYS * 86_400_000) return { items, mark: true }
  return { items, mark: !lines.some(l => l.id !== null && waiting.has(l.id)) }
}

/** How long a cart waits for a shop that is only closed for now. */
export const CART_WAIT_DAYS = 7

/** /api/cart/abandon sets a cart's reminder time this long after every save. */
export const CART_REMIND_HOURS = 2

/**
 * When the cart was last saved. There is one row per phone and its created time never moves, but
 * every save sets the reminder time again, so a returning customer's new cart counts from its own save.
 */
export function cartSavedAt(expiresAt: Date): Date {
  return new Date(expiresAt.getTime() - CART_REMIND_HOURS * 3_600_000)
}

/**
 * The lines a reminder names: a line whose product is known and no longer visible (blocked, or of a
 * banned or hidden shop) is left out. A line with no id is unknown, not hidden, and is kept, so a
 * cart stored without ids is reminded exactly as before.
 */
export function remindableLines(lines: CartLine[], visible: ReadonlySet<string>): AbandonedCartItem[] {
  return lines
    .filter(l => l.id === null || visible.has(l.id))
    .map(({ name, quantity, price, image }) => ({ name, quantity, price, image }))
}
