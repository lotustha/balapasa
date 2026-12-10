// The small rules of the checkout's DeliveryQuickForm (spec section 7), kept here so node:test can
// check them. Pure: type imports only (the phone normaliser is passed in, like quote.ts's deps).

import type { Destination } from './types'

/** /api/shipping/quote refuses a shorter address. */
export const MIN_ADDRESS_CHARS = 6
/** Quotes are asked for this long after the last change. */
export const QUOTE_DEBOUNCE_MS = 600

/** `offerId` only on a line bought from a store offer: the quote hashes it into the token. */
export interface QuoteLine { productId: string; variantId: string | null; quantity: number; offerId?: string }

/** Phone valid (by `normalisePhone`, normally normaliseNepalMobile) and address long enough. */
export function canQuote(phone: string, address: string, normalisePhone: (s: string) => string | null): boolean {
  return normalisePhone(phone) !== null && address.trim().length >= MIN_ADDRESS_CHARS
}

/** Every cart line, seller lines included: the quote token's item hash covers the whole cart. */
export function quoteItems(items: { id: string; variantId?: string | null; quantity: number; offerId?: string | null }[]): QuoteLine[] {
  return items.map(i => ({
    productId: i.id, variantId: i.variantId ? i.variantId : null, quantity: i.quantity,
    ...(i.offerId ? { offerId: i.offerId } : {}),
  }))
}

/** What a quote depends on; an unchanged key needs no new quote. */
export function quoteKey(v: { phone: string; address: string; lat?: number; lng?: number; pick?: string; items: QuoteLine[] }): string {
  return JSON.stringify([
    v.phone.replace(/\D/g, '').slice(-10), v.address.trim(), v.lat ?? null, v.lng ?? null, v.pick ?? null,
    v.items.map(i => (i.offerId ? [i.productId, i.variantId, i.quantity, i.offerId] : [i.productId, i.variantId, i.quantity])),
  ])
}

/** The city is looked up (POST /api/shipping/city) from this many characters, before a quote is possible. */
export const MIN_CITY_CHARS = 3

/** What the resolved city depends on: the text, the pin and the customer's pick. */
export function cityKey(v: { address: string; lat?: number; lng?: number; pick?: string }): string {
  return JSON.stringify([v.address.trim(), v.lat ?? null, v.lng ?? null, v.pick ?? null])
}

// One rate-limit bucket for /api/shipping/quote and /api/shipping/city: the form asks one or the
// other after each pause in typing, so together they are one stream of lookups. Many customers of
// one mobile carrier share an address: the limit is there to stop a script, not a shopper.
export const SHIPPING_LOOKUPS_PER_WINDOW = 300
export const SHIPPING_LOOKUP_WINDOW_MS = 5 * 60 * 1000
export const shippingLookupBucket = (ip: string): string => `shipping-quote:${ip}`
/** What the form says when a route answers `pinIgnored`. */
export const PIN_OUTSIDE_NEPAL = 'The pin is outside Nepal and was ignored.'

export interface Coords { lat: number; lng: number }

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * A box around Nepal, a little wider than the border. A pin outside it is a mistake (a saved 0,0,
 * swapped numbers): the quote and city routes ignore it (usablePin) instead of asking the map about it.
 */
export function pinInNepal(lat: number, lng: number): boolean {
  return finite(lat) && finite(lng) && lat >= 26.2 && lat <= 30.6 && lng >= 79.9 && lng <= 88.3
}

/**
 * The pin a shipping route resolves with. A pin outside Nepal is dropped and flagged, so the
 * address is resolved by its text alone and a saved address with bad coordinates still checks
 * out; half a pin (one number) is no pin and nothing to flag.
 */
export function usablePin(lat: unknown, lng: unknown): { pin?: Coords; pinIgnored: boolean } {
  if (!finite(lat) || !finite(lng)) return { pinIgnored: false }
  return pinInNepal(lat, lng) ? { pin: { lat, lng }, pinIgnored: false } : { pinIgnored: true }
}

/**
 * The pin the form hands up (to the order, a seller's package, "save this address"): none when it
 * is the pin a route answered `pinIgnored` for. The pin stays in the form, with its note under
 * the map, until the customer moves or removes it.
 */
export function pinToHandUp(pin: Coords | null, ignored: Coords | null): Coords | null {
  if (!pin) return null
  return ignored && ignored.lat === pin.lat && ignored.lng === pin.lng ? null : pin
}

/**
 * The map pin after the address text changed. A pin says where the address is, so it stays
 * while the text still names that place:
 *   typed       the customer wrote in the field. `pinText` is the text the pin goes with (what
 *               the pin wrote, the text it was set on, or the saved address it came with). The
 *               pin stays while every word of it is still in the field, in any place and any
 *               case: the customer is adding a house number or a landmark. It is removed once a
 *               word is deleted or replaced (the field cleared, another place typed). With no
 *               such text there is nothing to compare, and the pin stays;
 *   suggestion  a suggestion was taken: another place, the pin is removed;
 *   selector    the dropdown form was applied: its own coordinates when it has both, else no pin;
 *   pin         the pin itself wrote the text: it stays.
 * The server still asks when the text clearly names another district than the pin.
 */
export function pinAfterAddressEdit(
  pin: Coords | null,
  edit:
    | { by: 'typed'; pinText: string | null | undefined; to: string }
    | { by: 'suggestion' }
    | { by: 'selector'; coords?: { lat?: number | null; lng?: number | null } | null }
    | { by: 'pin' },
): Coords | null {
  if (!pin || edit.by === 'pin') return pin
  if (edit.by === 'suggestion') return null
  if (edit.by === 'typed') {
    const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
    const now = new Set(words(edit.to))
    return words(edit.pinText ?? '').every(w => now.has(w)) ? pin : null
  }
  const c = edit.coords
  return c && finite(c.lat) && finite(c.lng) ? { lat: c.lat, lng: c.lng } : null
}

/**
 * The map pin after the customer chose a city. When the choices are the typed place against the
 * pinned one (only the pinned one carries coordinates), choosing anything else says the pin is
 * wrong: it is removed. In every other case the pin stays.
 */
export function pinAfterCityPick<P>(
  pin: P | null,
  candidates: { id: string; dest?: { lat?: number; lng?: number } }[],
  pickedId: string,
): P | null {
  if (!pin) return null
  const at = (c: { dest?: { lat?: number; lng?: number } }) => finite(c.dest?.lat) && finite(c.dest?.lng)
  const mixed = candidates.some(at) && !candidates.every(at)
  if (!mixed) return pin
  const picked = candidates.find(c => c.id === pickedId)
  return picked && at(picked) ? pin : null
}

/** What a map pin found (the reverse lookup's names); any of it may be missing. */
export interface PinPlace { suburb?: string; neighbourhood?: string; street?: string; city?: string; district?: string }

function joinDistinct(parts: (string | undefined)[]): string {
  const out: string[] = []
  for (const raw of parts) {
    const part = (raw ?? '').trim()
    if (part && !out.some(x => x.toLowerCase() === part.toLowerCase())) out.push(part)
  }
  return out.join(', ')
}

/** "Kathmandu Metropolitan City" -> "Kathmandu": the name people write in an address. */
function plainCity(s: string | undefined): string | undefined {
  return s?.replace(/\s+(sub[-\s]?metropolitan city|metropolitan city|rural municipality|municipality)\s*$/i, '')
}

/** The address line a pin writes: "suburb or neighbourhood, road, city". Empty when the lookup found nothing. */
export function pinAddressText(p: PinPlace): string {
  return joinDistinct([p.suburb || p.neighbourhood, p.street, plainCity(p.city) || p.district])
}

/** What the pin found, for the line under the map ("Bafal, Kathmandu"); null when nothing. */
export function pinFoundText(p: PinPlace): string | null {
  return joinDistinct([p.suburb || p.neighbourhood || p.street, plainCity(p.city) || p.district]) || null
}

/**
 * The address field after a pin is confirmed. The pin's text goes in when the field is empty or
 * still holds exactly what an earlier pin wrote (`pinWrote`); anything the customer typed is kept.
 */
export function addressAfterPin(current: string, pinWrote: string | null, pinText: string): string {
  if (!pinText.trim()) return current
  const now = current.trim()
  if (now === '' || (pinWrote !== null && now === pinWrote.trim())) return pinText
  return current
}

const VALLEY_FIRST = ['Kathmandu', 'Lalitpur', 'Bhaktapur']

/**
 * The city chooser's buttons: the most likely first (the current candidates, then the valley
 * districts, then the other districts by name), filtered by what is typed in its search box.
 * A district is chosen as "place:<District>".
 */
export function cityChoices(
  candidates: { id: string; label: string }[], districts: string[], query: string,
): { id: string; label: string }[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const out: { id: string; label: string }[] = []
  const add = (id: string, label: string) => { if (!out.some(x => same(x.label, label))) out.push({ id, label }) }
  for (const c of candidates) add(c.id, c.label)
  const sorted = [...districts].sort((a, b) => a.localeCompare(b))
  for (const v of VALLEY_FIRST) { const d = sorted.find(x => same(x, v)); if (d) add(`place:${d}`, d) }
  for (const d of sorted) add(`place:${d}`, d)
  const q = query.trim().toLowerCase()
  return q ? out.filter(x => x.label.toLowerCase().includes(q)) : out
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
