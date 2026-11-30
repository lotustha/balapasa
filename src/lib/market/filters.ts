// The results page's filters as addresses (the Marketplace layout's /products). No imports: the
// page, the filter column, the sheet and the chips all build their links here, so a chip, a
// checkbox and the sort select can never disagree about what the page is showing.
//
// The parameters are today's: category, search, sort, featured, minPrice, maxPrice, onSale,
// flash, isNew, inStock, page. The words searched for and the order chosen are not filters.

export type ResultsParams = Record<string, string | undefined>

/** Every key an address keeps, in the order the Classic listing writes them. */
const KEYS = ['category', 'search', 'sort', 'featured', 'minPrice', 'maxPrice', 'onSale', 'flash', 'isNew', 'inStock', 'page'] as const

const TOGGLES = [
  { key: 'onSale', label: 'On sale' },
  { key: 'flash', label: 'Flash deals' },
  { key: 'isNew', label: 'New arrivals' },
  { key: 'inStock', label: 'In stock' },
  { key: 'featured', label: 'Featured' },
] as const

/** The "Show only" toggles the filter column offers (Featured comes only from a "See all" link). */
export const SHOW_ONLY = TOGGLES.filter(t => t.key !== 'featured')

const money = (n: number) => `NPR ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n)}`

/** A price parameter as a whole number of rupees above zero, or null when it is not one. */
export function priceValue(v: string | undefined | null): number | null {
  if (v == null) return null
  const n = Number(String(v).replace(/[\s,]/g, ''))
  if (!Number.isFinite(n) || String(v).trim() === '') return null
  const whole = Math.round(n)
  return whole > 0 ? whole : null
}

/** "phone-accessories" as "Phone Accessories", for a category whose name is not known. */
function titleFromSlug(slug: string): string {
  return slug.split('-').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

/**
 * The listing's address with `change` applied: a key set to '' or null is removed. Any change
 * other than the page goes back to page one; page 1 is written as no page at all.
 */
export function resultsHref(base: string, params: ResultsParams, change: Record<string, string | null | undefined>): string {
  const next: ResultsParams = { ...params }
  if (!('page' in change)) delete next.page
  for (const [k, v] of Object.entries(change)) next[k] = v ?? undefined
  if (next.page === '1') delete next.page
  const sp = new URLSearchParams()
  for (const k of KEYS) {
    const v = next[k]
    if (v) sp.set(k, v)
  }
  const q = sp.toString()
  return `${base}${q ? `?${q}` : ''}`
}

/**
 * The filters in force, each with its chip's words and the address that removes it alone. The
 * price is one filter (lowest and highest together). Order: category, price, then the toggles in
 * the filter column's order.
 */
export function activeFilters(params: ResultsParams, opts: { base: string; categoryName?: string | null }): { key: string; label: string; removeHref: string }[] {
  const out: { key: string; label: string; removeHref: string }[] = []
  const remove = (change: Record<string, string>) => resultsHref(opts.base, params, change)
  if (params.category) {
    out.push({ key: 'category', label: opts.categoryName || titleFromSlug(params.category), removeHref: remove({ category: '' }) })
  }
  const min = priceValue(params.minPrice)
  const max = priceValue(params.maxPrice)
  if (min !== null || max !== null) {
    const label = min !== null && max !== null ? `${money(min)} to ${money(max)}`
      : min !== null ? `${money(min)} and over`
      : `Up to ${money(max as number)}`
    out.push({ key: 'price', label, removeHref: remove({ minPrice: '', maxPrice: '' }) })
  }
  for (const t of TOGGLES) {
    if (params[t.key] === 'true') out.push({ key: t.key, label: t.label, removeHref: remove({ [t.key]: '' }) })
  }
  return out
}

/** How many filters are in force (the number on the Filters button). Sort, page and the words searched are not counted. */
export function filterCount(params: ResultsParams): number {
  return activeFilters(params, { base: '' }).length
}

/**
 * The price fields as parameters: whole rupees, blanks and anything that is not a positive amount
 * left out, and the larger of the two always the maximum.
 */
export function priceParams(min: string | undefined | null, max: string | undefined | null): { minPrice?: string; maxPrice?: string } {
  let lo = priceValue(min)
  let hi = priceValue(max)
  if (lo !== null && hi !== null && lo > hi) [lo, hi] = [hi, lo]
  const out: { minPrice?: string; maxPrice?: string } = {}
  if (lo !== null) out.minPrice = String(lo)
  if (hi !== null) out.maxPrice = String(hi)
  return out
}

const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'rating', label: 'Top rated' },
]

/** The sort choices: today's values, with "Best match" (the ranking) first only when the switch is on. */
export function sortOptions(marketplace: boolean): { value: string; label: string }[] {
  return marketplace ? [{ value: 'best', label: 'Best match' }, ...SORTS] : [...SORTS]
}

/** The choice the sort select shows: the order the list is really in. */
export function sortValue(params: ResultsParams, marketplace: boolean): string {
  const options = sortOptions(marketplace)
  const asked = params.sort
  if (asked && options.some(o => o.value === asked)) return asked
  return marketplace ? 'best' : 'newest'
}
