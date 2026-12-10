// Store offers at the till: whether a cart line bought "from another store" may be ordered, what it
// costs, and which offers a product page may list. An offer is another platform shop selling a house
// product (today Bala Pasa's Daraz copy of a TrendWave listing; prisma model ProductOffer).
//
// Pure and import-free, like shop-state.ts: the order route, the quote, cart-flags and the product
// page all decide from here, so the page never lists an offer the checkout would refuse.

/** The columns of a product_offers row these rules read. */
export interface OfferFacts {
  id: string
  productId: string
  variantId: string | null
  shopId: string
  price: number
  salePrice: number | null
  stock: number
  isActive: boolean
}

/** The parts of the shop scope that decide an offer (ShopScope has them all). */
export interface OfferScope {
  platformShopIds: string[]
  /** Platform shops that are open. */
  orderShopIds: string[]
  /** Visible shops, open or closed. */
  pageShopIds: string[]
}

/**
 * Why an offer line may not be ordered; null when it may.
 *  - `missing`: no such offer (or it was deleted with its product).
 *  - `wrong-line`: the offer is for another product or another option of it.
 *  - `inactive`: the admin switched it off.
 *  - `not-platform`: an outside seller's offer. v1 sells only the platform's own shops' offers,
 *    which are house orders, so no commission, credit or deadline logic is involved.
 *  - `hidden`: its shop is not public.
 *  - `closed`: its shop is closed for now (named to the customer, like a closed shop's product).
 */
export type OfferRefusal = 'missing' | 'wrong-line' | 'inactive' | 'not-platform' | 'hidden' | 'closed'

/** The offer id a cart line carries: a non-empty string, else none (every line before offers). */
export function offerIdOf(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 64 ? raw : null
}

export function offerRefusal(
  offer: OfferFacts | null | undefined,
  line: { productId: string; variantId: string | null },
  scope: OfferScope,
): OfferRefusal | null {
  if (!offer) return 'missing'
  if (offer.productId !== line.productId || (offer.variantId ?? null) !== (line.variantId ?? null)) return 'wrong-line'
  if (!offer.isActive) return 'inactive'
  if (!scope.platformShopIds.includes(offer.shopId)) return 'not-platform'
  if (!scope.pageShopIds.includes(offer.shopId)) return 'hidden'
  if (!scope.orderShopIds.includes(offer.shopId)) return 'closed'
  return null
}

/**
 * A cart line bought from an offer, as the till prices it: the refusal, or the unit price and the
 * offer's shop (which package the line belongs to: a platform shop, so the house package). The
 * offer's option must still be on sale on the product (`option-gone` otherwise).
 */
export function offerLine(input: {
  line: { productId: string; variantId: string | null }
  offer: OfferFacts | null | undefined
  activeVariantIds: string[]
  scope: OfferScope
}): { ok: true; price: number; shopId: string } | { ok: false; refusal: OfferRefusal | 'option-gone' } {
  const refusal = offerRefusal(input.offer, input.line, input.scope)
  if (refusal) return { ok: false, refusal }
  const offer = input.offer as OfferFacts
  if (offer.variantId && !input.activeVariantIds.includes(offer.variantId)) return { ok: false, refusal: 'option-gone' }
  return { ok: true, price: offerUnitPrice(offer), shopId: offer.shopId }
}

/** What one unit costs from the offer: its sale price when it has one (the shop's rule set both). */
export function offerUnitPrice(offer: { price: number; salePrice: number | null }): number {
  return offer.salePrice != null && offer.salePrice > 0 ? offer.salePrice : offer.price
}

/** One offer as the product page lists it. No Daraz ids or figures travel to the browser. */
export interface PageOffer {
  id: string
  variantId: string | null
  price: number
  salePrice: number | null
  stock: number
  shop: { name: string; slug: string; logo: string | null }
}

/**
 * The offers a product page lists: switched on, in stock, of a platform shop that is open right
 * now (the same test as the checkout's), and not of the product's own shop. Cheapest first.
 * The page is cached for 300 seconds, so the checkout checks again; this only keeps the list honest.
 */
export function offersForPage(
  offers: (OfferFacts & { shop: { name: string; slug: string; logo: string | null } })[],
  ownShopId: string | null,
  scope: OfferScope,
): PageOffer[] {
  return offers
    .filter(o => o.stock > 0 && o.shopId !== ownShopId
      && offerRefusal(o, { productId: o.productId, variantId: o.variantId }, scope) === null)
    .map(o => ({
      id: o.id, variantId: o.variantId ?? null, price: o.price, salePrice: o.salePrice ?? null, stock: o.stock,
      shop: { name: o.shop.name, slug: o.shop.slug, logo: o.shop.logo ?? null },
    }))
    .sort((a, b) => offerUnitPrice(a) - offerUnitPrice(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The offers for the option the customer has chosen (null: a product with no options). */
export function offersForVariant<T extends { variantId: string | null }>(offers: T[], variantId: string | null): T[] {
  return offers.filter(o => (o.variantId ?? null) === (variantId ?? null))
}
