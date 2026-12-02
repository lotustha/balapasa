// What the vendor panel's Products page says about a shop's catalog. Pure: no imports, so
// `node --test` loads it and the browser bundle gets no server code. The price rule's reading and
// arithmetic are twins of scripts/daraz/catalog-rules.mjs (parsePercent, applyPriceRule); a test
// holds them equal, so the example a seller sees is the price the catalog job writes.

export interface CatalogShop {
  catalogSync: boolean
  catalogStatus: string | null
  catalogNote: string | null
  /** The last good copy. */
  catalogSyncedAt: string | null
  catalogStale: boolean
  products: number
  /** Of those, the ones Bala Pasa has blocked. Absent where the caller does not count them. */
  blocked?: number
  listed: boolean
  tier: string
  dailyOrderLimit: number | null
  websiteOrdersToday: number
  pricePercent: number
  isHouse: boolean
  /** When the shop started selling on the website; null or absent while it has not. */
  sellingSince?: string | null
  abilities: { priceRule: boolean }
}

// ── The price rule ───────────────────────────────────────────────────────────

const PERCENT_MIN = -50
const PERCENT_MAX = 100
export const RULE_ERROR = `Enter a percentage between ${PERCENT_MIN} and ${PERCENT_MAX}`
export const RULE_APPLIES = 'Applies the next time your catalog is copied (every morning)'
export const HOUSE_PRICES = 'Website prices for this shop are managed in Settings, Daraz.'
export const NOT_COPIED_TO_SITE = "This shop's Daraz catalog is not copied to the website."

/** What was typed, as the server will read it: a percentage with one decimal place, or null. */
export function readPercent(typed: string): number | null {
  const text = typed.trim()
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) return null
  const n = Number(text)
  if (!Number.isFinite(n) || n < PERCENT_MIN || n > PERCENT_MAX) return null
  return Math.round(n * 10) / 10 || 0
}

const EXAMPLE_PRICE = 1000
const rupees = (n: number) => `Rs ${Math.round(n).toLocaleString('en-US')}`

/** "A Rs 1,000 item on Daraz shows here at Rs 950." */
export function ruleExample(percent: number): string {
  const shown = percent === 0 ? EXAMPLE_PRICE : Math.max(1, Math.round(EXAMPLE_PRICE * (1 + percent / 100)))
  return `A ${rupees(EXAMPLE_PRICE)} item on Daraz shows here at ${rupees(shown)}.`
}

/** The rule for someone who cannot change it. */
export function ruleText(percent: number): string {
  if (!percent) return 'Same as the Daraz price'
  return `Daraz price ${percent < 0 ? 'minus' : 'plus'} ${Math.abs(percent)}%`
}

export type PriceRuleMode = 'form' | 'text' | 'house' | 'not-copied'

/**
 * Which of the four price rule lines a shop gets. The house shop's prices are managed in
 * Settings; a shop whose catalog is not copied has no rule to show, whoever asks (the platform
 * owner holds the ability on Bala Pasa, where a percentage would do nothing).
 */
export function priceRuleMode(shop: Pick<CatalogShop, 'isHouse' | 'catalogSync' | 'abilities'>): PriceRuleMode {
  if (shop.isHouse) return 'house'
  if (!shop.catalogSync) return 'not-copied'
  return shop.abilities.priceRule ? 'form' : 'text'
}

// ── The summary ──────────────────────────────────────────────────────────────

export const HELD_BACK = "Your listings are held back from the store's search and home page until the next successful copy."
export const NOT_OPEN_YET = 'selling on the website has not opened yet.'

export interface CopyStatus {
  tone: 'ok' | 'bad' | 'muted'
  label: 'OK' | 'Failed' | 'Not copied yet'
  /** When the last good copy was; null when there has been none. */
  at: string | null
  /** A failed copy's own message. */
  message: string | null
  /** The held-back sentence, for a seller's shop whose last good copy is too old. */
  held: string | null
  /** "214 products", counted live. */
  products: string
  /** "3 blocked by Bala Pasa", or null when none is. */
  blocked: string | null
  /** What to expect, for a shop with no copy on record. */
  hint: string | null
}

/** "3 blocked by Bala Pasa": blocked products, counted apart from the rest. Null when there are none. */
export function blockedLine(shop: Pick<CatalogShop, 'blocked'>): string | null {
  return shop.blocked ? `${shop.blocked} ${NOT_COPIED_BLOCKED}` : null
}

/** A failed copy's message, without the command line the job appends for the platform's operator. */
function failureMessage(note: string | null): string {
  return (note ?? '').replace(/\s*If the shop really shrank, run once:[\s\S]*$/, '').trim() || 'The copy did not finish.'
}

/** The last copy from Daraz. Null for a shop whose catalog is not copied at all. */
export function copyStatus(shop: CatalogShop, isPlatform: boolean): CopyStatus | null {
  if (!shop.catalogSync) return null
  const failed = shop.catalogStatus === 'FAILED'
  const at = shop.catalogSyncedAt
  const products = `${shop.products} product${shop.products === 1 ? '' : 's'}`
  const blocked = blockedLine(shop)
  // "Held back until the next successful copy" is for a catalog that went stale. A shop with no
  // good copy yet has no listings to hold back: it is told "not copied yet" (or its failure).
  const held = !isPlatform && shop.catalogStale && at ? HELD_BACK : null
  if (failed) return { tone: 'bad', label: 'Failed', at, message: failureMessage(shop.catalogNote), held, products, blocked, hint: null }
  if (!at) {
    // Products can be here before any copy is on record: the house shop's were, before copies were recorded on the shop.
    const hint = shop.products > 0
      ? 'No copy has been recorded for this shop yet. Your catalog is copied every morning.'
      : 'Your catalog is copied every morning. Products appear here after the first copy.'
    return { tone: 'muted', label: 'Not copied yet', at: null, message: null, held: null, products, blocked, hint }
  }
  return { tone: 'ok', label: 'OK', at, message: null, held, products, blocked, hint: null }
}

export const listedLine = (shop: Pick<CatalogShop, 'listed'>) => `${shop.listed ? 'Yes' : 'No'}. The platform lists your shop.`

const TIER_NAMES: Readonly<Record<string, string>> = { NEW: 'New seller', RISING: 'Rising seller', TRUSTED: 'Trusted seller', TOP: 'Top seller' }

/** "New seller, up to 10 website orders a day". The limit is the shop's own, which the admin may have set apart from the tier's. */
export function tierLine(shop: Pick<CatalogShop, 'tier' | 'dailyOrderLimit'>): string {
  const limit = shop.dailyOrderLimit === null
    ? 'no daily limit on website orders'
    : `up to ${shop.dailyOrderLimit} website order${shop.dailyOrderLimit === 1 ? '' : 's'} a day`
  const name = TIER_NAMES[shop.tier]
  return name ? `${name}, ${limit}` : limit[0].toUpperCase() + limit.slice(1)
}

/**
 * The platform's shops show today's count (that line is piece 3's, unchanged). A seller's shop
 * that has not started selling is told it has not opened; a selling one shows today's website
 * orders against its limit.
 */
export function websiteOrdersLine(shop: Pick<CatalogShop, 'websiteOrdersToday' | 'dailyOrderLimit'>, isPlatform: boolean, selling?: boolean): string {
  if (!isPlatform) {
    if (!selling) return NOT_OPEN_YET
    return shop.dailyOrderLimit === null ? `${shop.websiteOrdersToday} today, no daily limit` : `${shop.websiteOrdersToday} of ${shop.dailyOrderLimit} today`
  }
  return shop.dailyOrderLimit === null ? `${shop.websiteOrdersToday} today` : `${shop.websiteOrdersToday} of ${shop.dailyOrderLimit} today`
}

/** Mirrors shop-state.ts SELLING_STALE_HOURS (this file imports nothing). */
const SELLING_STALE_HOURS = 36

/**
 * Why a selling shop is not taking website orders right now, for its own people: the shop's
 * state (piece 3's reasons, and `busy`) with which kind of busy it is. A manager is not sent to
 * the Credit page, which is the owner's. Null when the shop is taking orders.
 */
export function sellingClosedLine(
  closed: 'limit' | 'paused' | 'stale' | 'busy' | 'hidden' | null,
  busy: 'credit' | 'backlog' | null,
  owner: boolean,
): string | null {
  const lead = 'Not taking website orders: '
  switch (closed) {
    case 'limit': return `${lead}today's limit of website orders is reached. Orders open again tomorrow.`
    case 'paused': return `${lead}the shop is paused. Resume it to take orders again.`
    case 'stale': return `${lead}the last good catalog copy from Daraz is more than ${SELLING_STALE_HOURS} hours old. Orders open again after the next good copy.`
    case 'hidden': return `${lead}the shop is not listed on the store.`
    case 'busy':
      if (busy === 'backlog') return `${lead}too many new orders are waiting. Accept or reject them to take new orders again.`
      return `${lead}available credit has reached the credit floor. ${owner ? 'Top up to take orders again.' : 'Ask the owner to top up.'}`
    default: return null
  }
}

// ── Products the copy left out ───────────────────────────────────────────────

export interface NotCopiedGroup { reason: string; count: number; names: string[]; text: string }

const NOT_COPIED_LINE = /^\s+NOT COPIED\s+(.*)$/
/** Copies of blacklist.ts's NOT_COPIED_BLOCKED and NOT_COPIED_LOOKALIKE (this file imports nothing); a test holds them equal. */
export const NOT_COPIED_BLOCKED = 'blocked by Bala Pasa'
export const NOT_COPIED_LOOKALIKE = 'looks like a blocked item'
export const NOT_COPIED_REASONS: readonly string[] = ['already listed by another shop', 'bad price, stock or picture', NOT_COPIED_BLOCKED, NOT_COPIED_LOOKALIKE]

/** The "NOT COPIED" lines of a catalog note, grouped by their reason, in the note's order. */
export function notCopied(note: string | null | undefined): NotCopiedGroup[] {
  const groups: NotCopiedGroup[] = []
  for (const line of String(note ?? '').split(/\r?\n/)) {
    const rest = NOT_COPIED_LINE.exec(line)?.[1]
    if (rest === undefined) continue
    const reason = NOT_COPIED_REASONS.find(r => rest.endsWith(`: ${r}`)) ?? ''
    const name = (reason ? rest.slice(0, -reason.length - 2) : rest).trim()
    let group = groups.find(g => g.reason === reason)
    if (!group) groups.push(group = { reason, count: 0, names: [], text: '' })
    group.count++
    if (name) group.names.push(name)
  }
  for (const g of groups) {
    g.text = `${g.count} product${g.count === 1 ? ' was' : 's were'} not copied${g.reason ? `: ${g.reason}` : ''}`
  }
  return groups
}

// ── The list ─────────────────────────────────────────────────────────────────

export const PRODUCT_STATES: readonly { value: '' | 'visible' | 'hidden' | 'soldout' | 'blocked'; label: string }[] = [
  { value: '', label: 'All' }, { value: 'visible', label: 'Visible' }, { value: 'hidden', label: 'Hidden' }, { value: 'soldout', label: 'Sold out' },
  { value: 'blocked', label: 'Blocked' },
]

/** In place of the stock of a product the seller switched off for the website. */
export const SOLD_OUT_HERE = 'Sold out on the website (your switch)'

export function stockText(p: { trackInventory: boolean; stock: number; soldOutHereAt?: string | null }): string {
  if (p.soldOutHereAt) return SOLD_OUT_HERE
  if (!p.trackInventory) return 'Always available'
  return p.stock > 0 ? `${p.stock} in stock` : 'Sold out'
}

/** The price a customer pays, and the price it is struck from when there is a real sale. */
export function shownPrice(p: { price: number; salePrice: number | null }): { now: number; was: number | null } {
  return p.salePrice !== null && p.salePrice < p.price ? { now: p.salePrice, was: p.price } : { now: p.price, was: null }
}

// ── The shop page ────────────────────────────────────────────────────────────

export const PAUSE_PLATFORM = "Pausing stops copying this shop's Daraz orders. It does not change your products."
export const PAUSE_VENDOR = "Pausing stops copying this shop's Daraz orders and products, and shows 'not taking orders right now' on the store."
export const pauseSentence = (isPlatform: boolean) => (isPlatform ? PAUSE_PLATFORM : PAUSE_VENDOR)
