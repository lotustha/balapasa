// How a stock adjustment (POST /api/admin/inventory/adjust) moves stock. No imports, so
// inventory-adjust.test.mjs loads it under plain node.
//   PURCHASE, RETURN: add |quantity|.
//   DAMAGE: removes |quantity|, stock floored at 0 (as before).
//   ADJUSTMENT: the manual correction honours the sign; a decrease below 0 is refused.

export const STOCK_BELOW_ZERO = "Stock can't go below 0."
export const ADJUST_TYPES = ['PURCHASE', 'ADJUSTMENT', 'RETURN', 'DAMAGE'] as const
export type AdjustType = (typeof ADJUST_TYPES)[number]

export type AdjustResult = { ok: true; delta: number; newStock: number } | { ok: false; error: string }

export function planAdjustment(type: string, quantity: unknown, stock: number): AdjustResult {
  if (!(ADJUST_TYPES as readonly string[]).includes(type)) return { ok: false, error: 'Unknown adjustment type' }
  const q = typeof quantity === 'number' ? quantity : Number(quantity)
  if (!Number.isInteger(q)) return { ok: false, error: 'Quantity must be a whole number.' }
  if (type === 'ADJUSTMENT') {
    const newStock = stock + q
    if (newStock < 0) return { ok: false, error: STOCK_BELOW_ZERO }
    return { ok: true, delta: q, newStock }
  }
  const delta = type === 'DAMAGE' ? -Math.abs(q) : Math.abs(q)
  return { ok: true, delta, newStock: Math.max(0, stock + delta) }
}
