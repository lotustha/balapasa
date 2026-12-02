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
 * The lines a reminder names: a line whose product is known and no longer visible (blocked, or of a
 * banned or hidden shop) is left out. A line with no id is unknown, not hidden, and is kept, so a
 * cart stored without ids is reminded exactly as before.
 */
export function remindableLines(lines: CartLine[], visible: ReadonlySet<string>): AbandonedCartItem[] {
  return lines
    .filter(l => l.id === null || visible.has(l.id))
    .map(({ name, quantity, price, image }) => ({ name, quantity, price, image }))
}
