// The Marketplace cart and checkout's small rules, with no imports (cart.test.mjs).

/** Set to true by Task 28, when the Marketplace forms of piece 4's cart and checkout exist. */
export const MARKET_PACKAGES_BUILT = false

/**
 * Whether the basket holds a seller's item. Until piece 4 is on the branch no line can be a
 * seller's (`canOrder` is false for them), so this is false; Task 26A replaces it with piece 4's
 * `hasSellerItems(groups)`.
 */
export const NO_SELLER_CHECKOUT_YET = false

/**
 * Which body the cart page and the checkout draw. Both ask this and nothing else decides.
 * Classic shell: Classic. Marketplace with no seller's item: this layout's flat cart and single
 * checkout. Marketplace with a seller's item: the Marketplace packages once they are built, and
 * until then the Classic body (piece 4's own grouped cart and packages) inside the Marketplace
 * header, navigation and footer, so no basket is drawn with the wrong words or numbers.
 */
export function cartArrangement(v: {
  shell: 'classic' | 'marketplace'
  hasSellerItems: boolean
  packagesBuilt: boolean
}): 'classic' | 'market-flat' | 'market-packages' {
  if (v.shell !== 'marketplace') return 'classic'
  if (!v.hasSellerItems) return 'market-flat'
  return v.packagesBuilt ? 'market-packages' : 'classic'
}

/**
 * A cart line's key: `id`, or `id:variantId` for a variant, then `@offerId` for a line bought from
 * a store offer (the key CartContext uses, so the Marketplace rows edit the right line).
 */
export function lineKey(item: { id: string; variantId?: string | null; offerId?: string | null }): string {
  const base = item.variantId ? `${item.id}:${item.variantId}` : item.id
  return item.offerId ? `${base}@${item.offerId}` : base
}

/** Rows and the units in them. */
export function cartCounts(items: readonly { quantity: number }[]): { lines: number; units: number } {
  return { lines: items.length, units: items.reduce((s, i) => s + i.quantity, 0) }
}

/** "Order summary, 5 items, NPR 5,989": the closed summary's line on a phone. `total` is already formatted. */
export function summaryLabel(units: number, total: string): string {
  return `Order summary, ${units} ${units === 1 ? 'item' : 'items'}, ${total}`
}

export type CheckoutSectionId = 'saved' | 'recipient' | 'address' | 'note' | 'delivery' | 'payment' | 'save'

export interface CheckoutSection {
  id: CheckoutSectionId
  n: number
  title: string
}

const SECTION_TITLES: Record<CheckoutSectionId, string> = {
  saved: 'Saved addresses',
  recipient: 'Recipient',
  address: 'Delivery address',
  note: 'Delivery note',
  delivery: 'Delivery option',
  payment: 'Payment',
  save: 'Save my details',
}

/**
 * The checkout's sections with their numbers. The list depends only on what is known when the
 * page opens (saved addresses, a guest), so a section that is drawn later, such as a new address
 * or the delivery options once the address is complete, has had its number from the start and no
 * number changes while the shopper fills the form.
 */
export function checkoutSections(v: { savedAddresses: boolean; guest: boolean }): CheckoutSection[] {
  const order: CheckoutSectionId[] = [
    ...(v.savedAddresses && !v.guest ? ['saved' as const] : []),
    'recipient', 'address', 'note', 'delivery', 'payment',
    ...(v.guest ? ['save' as const] : []),
  ]
  return order.map((id, i) => ({ id, n: i + 1, title: SECTION_TITLES[id] }))
}
