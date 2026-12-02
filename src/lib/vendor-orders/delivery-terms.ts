// A seller package's delivery charge, from the shop's own terms. No courier is asked at
// checkout, so the shop says where it delivers and what it charges, and this one function
// decides for the quote, the order and the customer's address change alike. Pure and
// import-free (node --test runs it).

export interface Terms {
  deliveryLocal: number               // whole rupees, inside the shop's own area
  deliveryElsewhere: number | null    // whole rupees; null for a shop that delivers in its own area only
  freeDeliveryOver: number | null     // whole rupees; null = never free
  deliversTo: 'NEPAL' | 'LOCAL'
  excluded: string[]                  // districts it does not deliver to
}

export interface Destination { district?: string | null; city?: string | null }

/** Nepal has 77 districts; a list longer than that is not a list of districts. */
const MAX_EXCLUDED = 77
const VALLEY = new Set(['kathmandu', 'lalitpur', 'bhaktapur'])

const norm = (s: string | null | undefined) => (typeof s === 'string' ? s.trim().toLowerCase() : '')

/** Whole rupees from a number or a string of digits; null when it is not one. */
function wholeRs(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 ? v : null
  if (typeof v === 'string' && /^\s*\d+\s*$/.test(v)) return Number(v.trim())
  return null
}
const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')

/**
 * The shop's terms from a form or a database row. Charges are whole rupees from 0 to `maxRs`;
 * the free-over amount is empty (never free) or at least Rs 1; the elsewhere charge is needed
 * for a shop that delivers across Nepal and ignored for one that delivers in its own area
 * only. When `districts` (the checkout's district list) is given, every excluded district
 * must be one of them and takes its spelling.
 */
export function parseTerms(raw: unknown, maxRs: number, districts?: string[]): { terms: Terms } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Fill in the delivery terms.' }
  const r = raw as Record<string, unknown>
  const range = `in whole rupees, from 0 to Rs ${maxRs}`

  const deliversTo = r.deliversTo
  if (deliversTo !== 'NEPAL' && deliversTo !== 'LOCAL') return { error: 'Choose where the shop delivers.' }

  const deliveryLocal = wholeRs(r.deliveryLocal)
  if (deliveryLocal === null || deliveryLocal > maxRs) return { error: `Enter the local delivery charge ${range}.` }

  let deliveryElsewhere: number | null = null
  if (deliversTo === 'NEPAL') {
    deliveryElsewhere = wholeRs(r.deliveryElsewhere)
    if (deliveryElsewhere === null || deliveryElsewhere > maxRs) return { error: `Enter the charge for the rest of Nepal ${range}.` }
  }

  let freeDeliveryOver: number | null = null
  if (!blank(r.freeDeliveryOver)) {
    freeDeliveryOver = wholeRs(r.freeDeliveryOver)
    if (freeDeliveryOver === null || freeDeliveryOver < 1) return { error: 'Enter the free delivery amount in whole rupees, or leave it empty.' }
  }

  const rawExcluded = r.excluded ?? []
  if (!Array.isArray(rawExcluded) || rawExcluded.some(d => typeof d !== 'string')) return { error: 'The districts the shop does not deliver to are not a list.' }
  const known = districts ? new Map(districts.map(d => [norm(d), d])) : null
  const excluded: string[] = []
  const seen = new Set<string>()
  for (const d of rawExcluded as string[]) {
    const key = norm(d)
    if (!key || seen.has(key)) continue
    let name = d.trim()
    if (known) {
      const canonical = known.get(key)
      if (!canonical) return { error: `${name} is not a district we deliver to.` }
      name = canonical
    }
    seen.add(key)
    excluded.push(name)
  }
  if (excluded.length > MAX_EXCLUDED) return { error: `List at most ${MAX_EXCLUDED} districts.` }

  return { terms: { deliveryLocal, deliveryElsewhere, freeDeliveryOver, deliversTo, excluded } }
}

/** The destination's place: its district when given, else its city. */
function placeOf(dest: Destination): string {
  return norm(dest.district) || norm(dest.city)
}

/** Inside the shop's own area: the same district, or both inside the Kathmandu valley. */
export function sameArea(shopDistrict: string, dest: Destination): boolean {
  const shop = norm(shopDistrict)
  const place = placeOf(dest)
  if (!shop || !place) return false
  return shop === place || (VALLEY.has(shop) && VALLEY.has(place))
}

/** False for an excluded district, and for anywhere outside the shop's own area when it delivers locally only. */
export function delivers(terms: Terms, shopDistrict: string, dest: Destination): boolean {
  const place = placeOf(dest)
  if (place && terms.excluded.some(d => norm(d) === place)) return false
  if (terms.deliversTo === 'LOCAL' && !sameArea(shopDistrict, dest)) return false
  return true
}

export function noDeliveryLine(shopName: string, place: string): string {
  return `${shopName} does not deliver to ${place}. Remove its items to check out the rest.`
}

/** For the "Sold by" box. A valley shop's own area is the whole valley, so it says so. */
export function deliversLine(terms: Terms, shopDistrict: string): string {
  const where = terms.deliversTo === 'NEPAL'
    ? 'Delivers across Nepal'
    : VALLEY.has(norm(shopDistrict)) ? 'Delivers in the Kathmandu valley only' : `Delivers in ${shopDistrict.trim()} only`
  return terms.excluded.length ? `${where}, except ${terms.excluded.join(', ')}` : where
}

/** The package's charge, or refused when the shop does not deliver there. */
export function packageDelivery(terms: Terms, shopDistrict: string, dest: Destination, subtotal: number):
  { refused: true } | { refused: false; charge: number; band: 'local' | 'elsewhere'; free: boolean } {
  if (!delivers(terms, shopDistrict, dest)) return { refused: true }
  const band = sameArea(shopDistrict, dest) ? 'local' : 'elsewhere'
  const charge = band === 'local' ? terms.deliveryLocal : terms.deliveryElsewhere
  // A shop across Nepal always has an elsewhere charge; terms without one cannot price the package.
  if (charge === null) return { refused: true }
  if (terms.freeDeliveryOver !== null && subtotal >= terms.freeDeliveryOver) return { refused: false, charge: 0, band, free: true }
  return { refused: false, charge, band, free: false }
}
