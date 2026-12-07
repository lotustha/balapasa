// The small rules of the checkout's DeliveryQuickForm (spec section 7), kept here so node:test can
// check them. Pure: type imports only (the phone normaliser is passed in, like quote.ts's deps).

import type { Destination } from './types'

/** /api/shipping/quote refuses a shorter address. */
export const MIN_ADDRESS_CHARS = 6
/** Quotes are asked for this long after the last change. */
export const QUOTE_DEBOUNCE_MS = 600

export interface QuoteLine { productId: string; variantId: string | null; quantity: number }

/** Phone valid (by `normalisePhone`, normally normaliseNepalMobile) and address long enough. */
export function canQuote(phone: string, address: string, normalisePhone: (s: string) => string | null): boolean {
  return normalisePhone(phone) !== null && address.trim().length >= MIN_ADDRESS_CHARS
}

/** Every cart line, seller lines included: the quote token's item hash covers the whole cart. */
export function quoteItems(items: { id: string; variantId?: string | null; quantity: number }[]): QuoteLine[] {
  return items.map(i => ({ productId: i.id, variantId: i.variantId ? i.variantId : null, quantity: i.quantity }))
}

/** What a quote depends on; an unchanged key needs no new quote. */
export function quoteKey(v: { phone: string; address: string; lat?: number; lng?: number; pick?: string; items: QuoteLine[] }): string {
  return JSON.stringify([
    v.phone.replace(/\D/g, '').slice(-10), v.address.trim(), v.lat ?? null, v.lng ?? null, v.pick ?? null,
    v.items.map(i => [i.productId, i.variantId, i.quantity]),
  ])
}

export interface SelectorAddress {
  province: string; district: string; municipality: string; ward: string; street: string; tole: string; landmark?: string
}

/** The old dropdown form's result as one line of address text, the order the old checkout posted. */
export function selectorAddressText(a: SelectorAddress): string {
  return [
    a.tole, a.street, a.ward ? `Ward ${a.ward}` : '', a.landmark ? `near ${a.landmark}` : '',
    a.municipality, a.district, a.province,
  ].map(s => (s ?? '').trim()).filter(Boolean).join(', ')
}

export interface SavedAddressParts {
  address: string
  house?: string | null
  road?: string | null
  city?: string | null
  municipality?: string | null
  district?: string | null
}

/**
 * A saved address as one line for the form. The account's address book keeps the street line in
 * `address` and the city apart, so house, road, the municipality (else the city) and the district
 * are added when the text does not already hold them (the old checkout saved the whole line).
 */
export function savedAddressText(a: SavedAddressParts): string {
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  const parts: string[] = []
  for (const raw of [a.address, a.house, a.road, a.municipality || a.city, a.district]) {
    const part = (raw ?? '').trim()
    if (!part) continue
    if (flat(parts.join(', ')).includes(flat(part))) continue
    parts.push(part)
  }
  return parts.join(', ')
}

/**
 * The option chosen after a new quote: the same one when it is still offered; otherwise the first
 * delivery option (they come sorted by what the customer pays), store pickup only when it is all
 * there is. After a REQUOTE refusal the customer chooses again, so nothing is chosen. With
 * `noAutoPick` (an address no partner could place) only the customer's own choice is kept.
 */
export function choiceAfterQuote(
  options: { id: string; provider: string }[], previousId: string | null, mustPickAgain: boolean, noAutoPick = false,
): string | null {
  if (mustPickAgain) return null
  if (previousId && options.some(o => o.id === previousId)) return previousId
  if (noAutoPick) return null
  return (options.find(o => o.provider !== 'STORE_PICKUP') ?? options[0])?.id ?? null
}

/** Spec section 9: the extra District dropdown, for a cart with seller items when no district was resolved. */
export function needsDistrictFor(sellerCart: boolean, resolved: Pick<Destination, 'district'> | null): boolean {
  return sellerCart && !resolved?.district
}
