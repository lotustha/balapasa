// The Marketplace product page's quantity rules, with no imports (quantity.test.mjs).

export interface QuantityCap {
  /** The highest quantity the stepper allows; 0 when sold out. */
  max: number
  /** Why it stops there: the stock, the sale's per-customer limit, or the plain per-order limit of untracked stock. */
  reason: 'stock' | 'limit' | 'order' | null
  /** What the stepper says when it stops; empty when sold out. */
  text: string
}

/**
 * Where the stepper stops, and why. The ceiling is Classic's own (`Math.min(variantStock,
 * qtyMax || variantStock)`, from useProductDetail's `variantStock` and `qtyMax`), so both
 * arrangements stop at the same number; this only adds the reason the Marketplace one says.
 */
export function quantityCap({ variantStock, qtyMax, untracked }: {
  variantStock: number
  qtyMax: number
  untracked: boolean
}): QuantityCap {
  const max = Math.max(0, Math.min(variantStock, qtyMax || variantStock))
  if (max <= 0) return { max: 0, reason: null, text: '' }
  if (qtyMax > 0 && qtyMax < variantStock) return { max, reason: 'limit', text: `Limit ${max} per customer` }
  if (untracked) return { max, reason: 'order', text: `Up to ${max} per order` }
  return { max, reason: 'stock', text: `Only ${max} in stock` }
}

interface SlimShop { id?: string; name: string; slug: string; logo?: string | null; accent?: string | null }

interface SlimIn {
  id: string; name: string; slug: string
  price: number; salePrice: number | null
  images: string[]; rating: number; reviewCount: number
  brand?: string | null
  shop?: SlimShop | null
  canOrder?: false
  takingOrders?: boolean
}

export interface SlimCardOut {
  id: string; name: string; slug: string
  price: number; salePrice: number | null
  images: string[]; rating: number; reviewCount: number
  brand?: string | null
  stock: number
  trackInventory: false
  shop?: { id: string; name: string; slug: string; logo: string | null; accent: string | null } | null
  canOrder?: false
}

/**
 * A product of a list that carries no stock (the related rows, the recently viewed lookup) as a
 * Marketplace card. It claims nothing about stock: stock is given as untracked, so the card never
 * says "Sold out", and the add button is offered only as Classic's Quick Add offers it (not for a
 * product that cannot be ordered). A shop travels only whole (with its id), as the card's link needs.
 */
export function slimCard(p: SlimIn): SlimCardOut {
  const card: SlimCardOut = {
    id: p.id, name: p.name, slug: p.slug, price: p.price, salePrice: p.salePrice,
    images: p.images, rating: p.rating, reviewCount: p.reviewCount,
    ...(p.brand !== undefined ? { brand: p.brand } : {}),
    stock: 0, trackInventory: false,
  }
  if (p.shop === null) card.shop = null
  else if (p.shop && typeof p.shop.id === 'string') {
    card.shop = { id: p.shop.id, name: p.shop.name, slug: p.shop.slug, logo: p.shop.logo ?? null, accent: p.shop.accent ?? null }
  }
  if (p.canOrder === false || p.takingOrders === false) card.canOrder = false
  return card
}
