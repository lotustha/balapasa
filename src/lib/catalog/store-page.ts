// The small rules of a shop's store page and of the shops directory: its sorts, its page
// numbers, its links, its words. Import-free, so they are tested with plain values
// (store-page.test.mjs).

/** Products on one page of a store. */
export const STORE_PAGE_SIZE = 24

/** The sorts of the products page; the ranking is the default and is offered first. */
export const STORE_SORTS = [
  { value: 'best',       label: 'Best match' },
  { value: 'newest',     label: 'Newest first' },
  { value: 'price-asc',  label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'rating',     label: 'Top rated' },
] as const

export type StoreSort = (typeof STORE_SORTS)[number]['value']

/** The sort a store page uses for what the address says: anything it does not know is the ranking. */
export function storeSort(raw: string | null | undefined): StoreSort {
  return STORE_SORTS.find(s => s.value === raw)?.value ?? 'best'
}

/** The page the address asks for; 1 for anything that is not a page number. */
export function storePageNumber(raw: string | null | undefined): number {
  const n = Math.floor(Number(raw))
  return Number.isFinite(n) && n >= 1 ? n : 1
}

/** How many pages `total` products make; an empty store is one (empty) page. */
export function storePageCount(total: number): number {
  return Math.max(1, Math.ceil((Number(total) || 0) / STORE_PAGE_SIZE))
}

/**
 * What a store page reads from its address. `deal` and `under` are set by Market's quick filters
 * and by the deals band's "See all": `deal` is "half" (50% off and more) or "sale" (any live
 * sale), `under` a price ceiling in whole rupees (the price the card shows, below it).
 */
export interface StoreParams { q?: string; category?: string; sort?: string; page?: string; deal?: string; under?: string }

export type StoreDeal = 'half' | 'sale'

/** The deal filter an address names, or null. */
export function storeDeal(raw: string | null | undefined): StoreDeal | null {
  return raw === 'half' || raw === 'sale' ? raw : null
}

/** The highest price ceiling an address may set. */
const UNDER_MAX = 10_000_000

/** The price ceiling an address names: a whole number of rupees from 1, or null. */
export function storeUnder(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || !/^[1-9][0-9]*$/.test(raw)) return null
  const n = Number(raw)
  return n <= UNDER_MAX ? n : null
}

/**
 * The address of a store page with the filters it has now and `overrides` applied (an empty
 * value removes one). Changing anything but the page goes back to page 1. The default sort
 * and page 1 are left out, so one page has one address.
 */
export function storePageHref(
  linkBase: string | null | undefined,
  slug: string,
  params: StoreParams,
  overrides: Partial<Record<keyof StoreParams, string>> = {},
): string {
  const next: StoreParams = { ...params, ...overrides }
  if (Object.keys(overrides).length > 0 && !('page' in overrides)) next.page = ''
  const sp = new URLSearchParams()
  if (next.q) sp.set('q', next.q)
  if (next.category) sp.set('category', next.category)
  if (next.sort && storeSort(next.sort) !== 'best') sp.set('sort', next.sort)
  const deal = storeDeal(next.deal)
  if (deal) sp.set('deal', deal)
  const under = storeUnder(next.under)
  if (under) sp.set('under', String(under))
  if (storePageNumber(next.page) > 1) sp.set('page', String(storePageNumber(next.page)))
  const query = sp.toString()
  return `${linkBase ?? ''}/shop/${slug}${query ? `?${query}` : ''}`
}

/** The page's title: "<shop> on <store name>". */
export function storeTitle(shopName: string, storeName: string): string {
  return `${shopName} on ${storeName}`
}

/**
 * What the grid's place says when it holds nothing. "No products yet" is said only about a
 * shop that has no product at all; a search or a category that matches nothing says so and
 * offers the way back.
 */
export function storeEmptyText(v: { shopHasProducts: boolean; filtered: boolean }): { title: string; hint: string; clear: boolean } {
  if (!v.shopHasProducts) {
    return { title: 'This shop has no products yet.', hint: 'Follow it to see what it adds.', clear: false }
  }
  return v.filtered
    ? { title: 'Nothing in this shop matches', hint: 'Try another word or category.', clear: true }
    : { title: 'This page is empty', hint: 'Go back to the first page of the shop.', clear: true }
}

/**
 * Whether a store page shows the plain filtered grid (the Marketplace templates' rule): the
 * address carries words, a category, a deal or a price ceiling, a sort other than the default,
 * or a page past the first. Sections are only for the unfiltered first page.
 */
export function storeFiltered(params: StoreParams): boolean {
  return !!(params.q || params.category) || storeDeal(params.deal) !== null || storeUnder(params.under) !== null
    || storeSort(params.sort) !== 'best' || storePageNumber(params.page) > 1
}

// ── The bodies of the four designs (shop/templates) ─────────────────────────────

export interface QuickFilter { key: 'all' | 'under' | 'half' | 'rated' | 'newest'; label: string; href: string; current: boolean }

/** The price of Market's "Under Rs 200" chip. */
export const QUICK_UNDER = 200

/**
 * Market's quick filters, each a real value of the address. All clears them (never the words or
 * the category); each other chip adds its value to what is chosen, and takes it off when chosen.
 */
export function storeQuickFilters(v: { linkBase: string | null | undefined; slug: string; params: StoreParams }): QuickFilter[] {
  const p = v.params
  const href = (o: Partial<Record<keyof StoreParams, string>>) => storePageHref(v.linkBase, v.slug, p, o)
  const under = storeUnder(p.under) === QUICK_UNDER
  const half = storeDeal(p.deal) === 'half'
  const sort = storeSort(p.sort)
  return [
    { key: 'all', label: 'All', href: href({ deal: '', under: '', sort: '' }),
      current: storeDeal(p.deal) === null && storeUnder(p.under) === null && sort === 'best' },
    { key: 'under', label: `Under Rs ${QUICK_UNDER}`, href: href({ under: under ? '' : String(QUICK_UNDER) }), current: under },
    { key: 'half', label: '50% off and more', href: href({ deal: half ? '' : 'half' }), current: half },
    { key: 'rated', label: 'Top rated', href: href({ sort: sort === 'rating' ? '' : 'rating' }), current: sort === 'rating' },
    { key: 'newest', label: 'New arrivals', href: href({ sort: sort === 'newest' ? '' : 'newest' }), current: sort === 'newest' },
  ]
}

export const DEALS_HALF_TITLE = '50% off and more'
export const DEALS_SALE_TITLE = 'On sale now'

/** The share off a price, 0 to 100; 0 for no sale (none, or a sale price at or above the price). */
function shareOff(p: { price: number; salePrice?: number | null }): number {
  if (typeof p.salePrice !== 'number' || !(p.price > 0) || !(p.salePrice < p.price)) return 0
  return ((p.price - p.salePrice) / p.price) * 100
}

/**
 * The deals band of a store page, from the shop's products on a live sale: those at 50% off or
 * more when three or more are (the same line as the "half" deal filter and Market's chip), else
 * every one on sale, biggest share first. Five when there are five,
 * else three, so the band is never half empty; null with fewer than three. `kind` is the deal
 * filter its "See all" sets.
 */
export function dealsBand<T extends { price: number; salePrice?: number | null }>(products: readonly T[]):
  { kind: StoreDeal; title: string; items: T[] } | null {
  const onSale = products
    .map((p, i) => ({ p, i, off: shareOff(p) }))
    .filter(x => x.off > 0)
    .sort((a, b) => b.off - a.off || a.i - b.i)
  // The "half" filter's own test (sale price at most half the price), so exactly 50% off is in.
  const half = onSale.filter(x => typeof x.p.salePrice === 'number' && x.p.salePrice <= x.p.price * 0.5)
  const [kind, list] = half.length >= 3 ? ['half' as const, half] : ['sale' as const, onSale]
  if (list.length < 3) return null
  const take = list.length >= 5 ? 5 : 3
  return { kind, title: kind === 'half' ? DEALS_HALF_TITLE : DEALS_SALE_TITLE, items: list.slice(0, take).map(x => x.p) }
}

/**
 * "New in store": the newest products that are not already in the popular row above it, so the
 * two rows never show the same card. `newest` is read longer than `take` to leave room for that.
 */
export function newInStore<T extends { id: string }>(newest: readonly T[], shown: readonly { id: string }[], take: number): T[] {
  const seen = new Set(shown.map(p => p.id))
  return newest.filter(p => !seen.has(p.id)).slice(0, Math.max(0, Math.floor(take)))
}

/** How many category tiles a section draws of `n` categories: eight, four or two (rows of four, two on a phone). */
export function tileCount(n: number): number {
  const c = Math.floor(Number(n) || 0)
  return c >= 8 ? 8 : c >= 4 ? 4 : c >= 2 ? 2 : 0
}

/** The ids of the places on a store page the tabs row links to. */
export const STORE_ANCHORS = { all: 'sf-all', categories: 'sf-categories', chips: 'sf-chips', rail: 'sf-rail' } as const

export interface StoreTab { key: 'home' | 'all' | 'categories'; label: string; count?: string; href: string; current: boolean }

/**
 * The tabs row under a store page's header. Every tab is a place on this page: Home (the plain
 * page), All products with its count (the full grid), Categories (the categories section, else
 * the category chips; left out with neither). No Reviews or About tab: the page has nothing to
 * put behind them. A shop with no products has no grid and no tabs row.
 */
export function storeTabs(v: {
  linkBase: string | null | undefined; slug: string; params: StoreParams; allCount: number; blocks: readonly string[]
}): StoreTab[] {
  if (!v.blocks.includes('grid')) return []
  const home = storePageHref(v.linkBase, v.slug, {})
  const filtered = storeFiltered(v.params)
  const tabs: StoreTab[] = [
    { key: 'home', label: 'Home', href: home, current: !filtered },
    { key: 'all', label: 'All products', count: Math.max(0, Math.floor(Number(v.allCount) || 0)).toLocaleString('en-US'), href: `${home}#${STORE_ANCHORS.all}`, current: filtered },
  ]
  const target = v.blocks.includes('categories') ? STORE_ANCHORS.categories : v.blocks.includes('chips') ? STORE_ANCHORS.chips : null
  if (target) tabs.push({ key: 'categories', label: 'Categories', href: `${home}#${target}`, current: false })
  return tabs
}

/** A Collections store page's sections: categories with three or more products, most first, at most four. */
export function storeCollections<T extends { name: string; count: number }>(categories: readonly T[]): T[] {
  return categories
    .filter(c => c.count >= 3)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 4)
}

/** The Marketplace shops list's count sentence. */
export function shopsCountLine(count: number, siteName: string): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'shop sells' : 'shops sell'} on ${siteName}`
}

/** The Marketplace shops list's no-match title. */
export function noShopCalled(words: string): string {
  return `No shop is called “${words}”`
}

/** The longest shop search kept. */
export const SHOP_QUERY_MAX = 60

/**
 * What a "find a shop by name" search looks for: the words trimmed, runs of spaces made one,
 * at most 60 characters (and no space left at the cut). Anything that is not text is no search.
 */
export function shopQuery(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\s+/g, ' ').trim().slice(0, SHOP_QUERY_MAX).trimEnd()
}

/** Two letters that stand for a shop with no logo. */
export function shopInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase()
}

/** A logo address a page may show: a file of this site, or https. Anything else is no logo. */
export function logoSrc(logo: string | null | undefined): string | null {
  if (!logo) return null
  if (logo.startsWith('/') && !logo.startsWith('//')) return logo
  return /^https:\/\//i.test(logo) ? logo : null
}

// ── The home page's two rows ─────────────────────────────────────────────────

/** How many shops the home page's "Featured shops" row holds. */
export const FEATURED_SHOPS_ROW = 8
/** How many products the home page's "From shops you follow" row holds. */
export const FOLLOWED_ROW = 8

/**
 * The shops of the "Featured shops" row, in the order given: none with the marketplace off,
 * none when fewer than two shops are visible (one shop is not a row), and never more than eight.
 */
export function featuredShopsRow<T>(marketplace: boolean, shops: readonly T[]): T[] {
  if (!marketplace || shops.length < 2) return []
  return shops.slice(0, FEATURED_SHOPS_ROW)
}

/**
 * What GET /api/follows/products answered, as the home row reads it: its product cards, or
 * nothing for any other body (an error, a signed-out or empty answer).
 */
export function readFollowedRow<T extends { id: string; slug: string }>(raw: unknown): T[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
  const list = (raw as { products?: unknown }).products
  if (!Array.isArray(list)) return []
  const cards = list.filter((p): p is T =>
    !!p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string' && typeof (p as { slug?: unknown }).slug === 'string')
  return cards.slice(0, FOLLOWED_ROW)
}

/** The sitemap's shop addresses: the directory and each visible shop, and nothing with the marketplace off. */
export function shopSitemapPaths(marketplace: boolean, slugs: readonly string[]): string[] {
  if (!marketplace) return []
  return ['/shops', ...slugs.map(slug => `/shop/${slug}`)]
}

/**
 * Whether the store page of a shop draws its cards with no add button: the shop is on holiday or
 * closed for maintenance. A shop closed for the day by its limit, a pause or an old catalog copy
 * keeps what it had.
 */
export function closedForMode(reason: string | null | undefined): boolean {
  return reason === 'holiday' || reason === 'maintenance'
}
