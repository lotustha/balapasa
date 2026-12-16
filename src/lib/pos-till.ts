// The till's money, decided on the server (POST /api/admin/pos). No imports, so pos-till.test.mjs loads it
// under plain node. The route reads each product and resolves its unit price with effectiveUnitPrice
// (src/lib/sale-status.ts, the storefront's sale rule) before calling this; everything here is integer paisa.
//
// Product ids and quantities come from the client. Line prices, the subtotal and the total are the server's.
// Prices, a subtotal or a total the client sent that differ from the server's are refused, so staff never
// charge an amount other than the one they saw.

export const PRICES_CHANGED = 'Prices changed. Refresh and try again.'
export const TILL_BAD_LINE = 'Each item needs a product id and a whole quantity of at least 1.'
export const TILL_UNKNOWN_PRODUCT = 'A product in the cart no longer exists. Refresh and try again.'

export interface TillProduct {
  id: string
  name: string
  /** The effective unit price now, in paisa. */
  unitPaisa: number
  isActive: boolean
  trackInventory: boolean
  stock: number
}

export interface TillLineIn { id?: unknown; quantity?: unknown; price?: unknown }

export interface TillInput {
  items: TillLineIn[]
  products: TillProduct[]
  /** As sent, in rupees. */
  discount?: unknown
  subtotal?: unknown
  total?: unknown
}

export interface TillLine { id: string; name: string; quantity: number; unitPaisa: number; linePaisa: number }

export type TillResult =
  | { ok: true; lines: TillLine[]; subtotalPaisa: number; discountPaisa: number; totalPaisa: number }
  | { ok: false; status: 400 | 409; error: string; lines?: ServerPrice[] }

/** The server's unit price of each product asked for, sent with "Prices changed" so callers can re-price. */
export interface ServerPrice { productId: string; unitPrice: number }

/** Rupees as sent (a number, maybe with float noise) to integer paisa; null when it is not a finite number. */
export function toPaisa(x: unknown): number | null {
  if (typeof x !== 'number' || !Number.isFinite(x)) return null
  return Math.round(x * 100)
}

export function paisaToRupees(p: number): number {
  return Math.round(p) / 100
}

/** The staff discount, clamped to 0 ≤ discount ≤ subtotal. Anything that is not a number is no discount. */
export function clampDiscount(discount: unknown, subtotalPaisa: number): number {
  const d = toPaisa(discount)
  if (d == null || d <= 0) return 0
  return Math.min(d, subtotalPaisa)
}

export function priceTill(input: TillInput): TillResult {
  const { items, products } = input
  if (!Array.isArray(items) || items.length === 0) return { ok: false, status: 400, error: 'No items' }

  const byId = new Map(products.map(p => [p.id, p]))
  const asked = new Map<string, number>()
  for (const i of items) {
    if (typeof i?.id !== 'string' || !i.id) return { ok: false, status: 400, error: TILL_BAD_LINE }
    if (typeof i.quantity !== 'number' || !Number.isInteger(i.quantity) || i.quantity < 1) {
      return { ok: false, status: 400, error: TILL_BAD_LINE }
    }
    if (!byId.has(i.id)) return { ok: false, status: 400, error: TILL_UNKNOWN_PRODUCT }
    asked.set(i.id, (asked.get(i.id) ?? 0) + i.quantity)
  }

  for (const [id, qty] of asked) {
    const p = byId.get(id)!
    if (!p.isActive) return { ok: false, status: 409, error: `${p.name} is a draft and not on sale.` }
    if (p.unitPaisa <= 0) return { ok: false, status: 409, error: `${p.name} has no price.` }
    if (p.trackInventory && p.stock < qty) {
      return {
        ok: false, status: 409,
        error: p.stock <= 0 ? `${p.name} is out of stock.` : `Only ${p.stock} of ${p.name} left.`,
      }
    }
  }

  const changed = (): TillResult => ({
    ok: false, status: 409, error: PRICES_CHANGED,
    lines: [...asked.keys()].map(id => ({ productId: id, unitPrice: paisaToRupees(byId.get(id)!.unitPaisa) })),
  })
  const lines: TillLine[] = []
  for (const i of items) {
    const p = byId.get(i.id as string)!
    const quantity = i.quantity as number
    if (i.price !== undefined && i.price !== null && toPaisa(i.price) !== p.unitPaisa) {
      return changed()
    }
    lines.push({ id: p.id, name: p.name, quantity, unitPaisa: p.unitPaisa, linePaisa: p.unitPaisa * quantity })
  }

  const subtotalPaisa = lines.reduce((s, l) => s + l.linePaisa, 0)
  const discountPaisa = clampDiscount(input.discount, subtotalPaisa)
  const totalPaisa = subtotalPaisa - discountPaisa

  if (input.subtotal !== undefined && input.subtotal !== null && toPaisa(input.subtotal) !== subtotalPaisa) return changed()
  if (input.total !== undefined && input.total !== null && toPaisa(input.total) !== totalPaisa) return changed()

  return { ok: true, lines, subtotalPaisa, discountPaisa, totalPaisa }
}
