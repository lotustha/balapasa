import { prisma } from '@/lib/prisma'
import { getShopScope, shopNameFor } from '@/lib/catalog/scope'
import { blockFor, orderRefusal, ITEM_UNAVAILABLE, type OrderBlock, type ShopScope } from '@/lib/catalog/shop-state'
import { offerIdOf, offerLine, type OfferFacts } from '@/lib/offer-line'

// Prices an order from the database. The browser and the mobile app send prices with the cart, but
// those are only ever used to notice that the customer was looking at stale numbers: what is
// charged always comes from here.

export interface PricedLine {
  id:           string          // product id
  variantId:    string | null
  variantTitle: string | null
  name:         string          // product name, with the variant in brackets when there is one
  image:        string
  quantity:     number
  price:        number          // unit price charged
  shopId:       string | null   // the product's shop, or the offer's: which package the line belongs to
  categoryId:   string | null   // for the commission rate of a seller's line
  /** Set only on a line bought from a store offer (product_offers): priced from it, written on the order item. */
  offerId?:     string
}

/** A line left out because its shop may not be ordered from (only with tolerateBlocks: the quote). */
export interface BlockedLine { id: string; shopId: string | null; block: OrderBlock; message: string; offerId?: string }

export type PricingResult =
  | { ok: true; lines: PricedLine[]; subtotal: number; blocked?: BlockedLine[] }
  | { ok: false; status: number; error: string }

const MAX_QTY = 999
// Rupee prices, so anything under this is rounding, not a different price.
const SAME_PRICE = 0.5

interface IncomingLine { id?: unknown; quantity?: unknown; variantId?: unknown; price?: unknown; salePrice?: unknown; offerId?: unknown }

const fail = (status: number, error: string): PricingResult => ({ ok: false, status, error })

// Same rule the product page uses, so the customer is charged what the page showed.
function productPrice(p: { price: number; salePrice: number | null; salePriceStartsAt: Date | null; salePriceExpiresAt: Date | null }, now: Date): number {
  const saleLive = p.salePrice != null
    && (!p.salePriceStartsAt  || p.salePriceStartsAt  <= now)
    && (!p.salePriceExpiresAt || p.salePriceExpiresAt >  now)
  return saleLive ? p.salePrice! : p.price
}

// With `tolerateBlocks` (the checkout quote), a line whose shop may not be ordered from is left
// out of `lines` and reported in `blocked`, so the page can say which items to take out. Without
// it, the answer is exactly what the order route has always had.
export async function priceOrderLines(
  raw: unknown, now: Date = new Date(), givenScope?: ShopScope, opts?: { tolerateBlocks?: boolean },
): Promise<PricingResult> {
  if (!Array.isArray(raw) || raw.length === 0) return fail(400, 'Your cart is empty.')

  const incoming: { id: string; quantity: number; variantId: string | null; sentPrice: number | null; offerId: string | null }[] = []
  for (const line of raw as IncomingLine[]) {
    const quantity = Number(line?.quantity)
    if (typeof line?.id !== 'string' || !line.id || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) {
      return fail(400, 'There is a problem with an item in your cart. Please remove it and add it again.')
    }
    const sent = Number(line.salePrice ?? line.price)
    incoming.push({
      id: line.id,
      quantity,
      variantId: typeof line.variantId === 'string' && line.variantId ? line.variantId : null,
      sentPrice: Number.isFinite(sent) ? sent : null,
      offerId: offerIdOf(line.offerId),
    })
  }

  const products = await prisma.product.findMany({
    where:  { id: { in: [...new Set(incoming.map(l => l.id))] } },
    select: {
      id: true, name: true, price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
      isActive: true, images: true, shopId: true, blockedAt: true, categoryId: true,
      variants: { where: { isActive: true }, select: { id: true, title: true, price: true, image: true } },
    },
  })
  const byId = new Map(products.map(p => [p.id, p]))
  // The order gate: whose product this is decides whether it may be ordered at all.
  const scope = givenScope ?? await getShopScope()

  // Store offers, read only when a line names one: a cart without (every app, every order before
  // offers) never touches the table.
  const offerIds = [...new Set(incoming.map(l => l.offerId).filter((x): x is string => !!x))]
  const offers = offerIds.length === 0 ? new Map<string, OfferFacts>() : new Map((await prisma.productOffer.findMany({
    where:  { id: { in: offerIds } },
    select: { id: true, productId: true, variantId: true, shopId: true, price: true, salePrice: true, stock: true, isActive: true },
  })).map(o => [o.id, o]))

  const lines: PricedLine[] = []
  const blocked: BlockedLine[] = []
  for (const l of incoming) {
    const p = byId.get(l.id)
    // A product the admin has blacklisted gets the same answer as a missing one.
    if (!p || !p.isActive || p.blockedAt) return fail(409, ITEM_UNAVAILABLE)

    // A line bought from another store's offer: the offer's shop decides whether it may be
    // ordered, and the offer's price is charged. In v1 only the platform's own shops' offers are
    // sold (house orders); anything else is refused like a missing item.
    if (l.offerId) {
      const offer = offers.get(l.offerId)
      const priced = offerLine({ line: { productId: p.id, variantId: l.variantId }, offer, activeVariantIds: p.variants.map(v => v.id), scope })
      if (!priced.ok) {
        if (priced.refusal === 'option-gone') return fail(409, `The option you chose for "${p.name}" is no longer available. Please choose again.`)
        if (priced.refusal !== 'closed') return fail(409, ITEM_UNAVAILABLE)
        const message = orderRefusal('closed', await shopNameFor(scope, offer!.shopId))!
        if (!opts?.tolerateBlocks) return fail(409, message)
        blocked.push({ id: p.id, shopId: offer!.shopId, block: 'closed', message, offerId: l.offerId })
        continue
      }
      const variant = l.variantId ? p.variants.find(v => v.id === l.variantId) ?? null : null
      lines.push({
        id: p.id,
        variantId: variant?.id ?? null,
        variantTitle: variant?.title ?? null,
        name: variant ? `${p.name} (${variant.title})` : p.name,
        image: variant?.image ?? p.images[0] ?? '',
        quantity: l.quantity,
        price: priced.price,
        shopId: priced.shopId,
        categoryId: p.categoryId,
        offerId: l.offerId,
      })
      continue
    }

    // A hidden shop's product and a seller's product get the same answer as a missing one;
    // a shop closed for the day is named, so the customer knows which items to take out.
    const block = blockFor(scope, p.shopId)
    if (block) {
      const message = orderRefusal(block, block === 'closed' ? await shopNameFor(scope, p.shopId) : null)!
      if (!opts?.tolerateBlocks) return fail(409, message)
      blocked.push({ id: p.id, shopId: p.shopId, block, message })
      continue
    }

    const base = productPrice(p, now)
    let variant = l.variantId ? p.variants.find(v => v.id === l.variantId) ?? null : null
    if (l.variantId && !variant) return fail(409, `The option you chose for "${p.name}" is no longer available. Please choose again.`)

    // Older clients (and the mobile app) do not say which variant was picked. The price they send
    // must then be one this product really has; it also tells us which variant it was.
    const pricedVariants = p.variants.filter(v => v.price != null)
    if (!variant && pricedVariants.length > 0) {
      const sent = l.sentPrice
      const matchesBase = sent != null && Math.abs(sent - base) < SAME_PRICE
      variant = sent == null ? null : pricedVariants.find(v => Math.abs(v.price! - sent) < SAME_PRICE) ?? null
      if (!variant && !matchesBase) return fail(409, `The price of "${p.name}" has changed. Please open the product and add it to your cart again.`)
    }

    lines.push({
      id: p.id,
      variantId: variant?.id ?? null,
      variantTitle: variant?.title ?? null,
      name: variant ? `${p.name} (${variant.title})` : p.name,
      image: variant?.image ?? p.images[0] ?? '',
      quantity: l.quantity,
      price: variant?.price ?? base,
      shopId: p.shopId,
      categoryId: p.categoryId,
    })
  }

  const subtotal = Math.round(lines.reduce((sum, l) => sum + l.price * l.quantity, 0) * 100) / 100
  return opts?.tolerateBlocks ? { ok: true, lines, subtotal, blocked } : { ok: true, lines, subtotal }
}
