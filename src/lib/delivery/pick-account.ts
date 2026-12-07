// Which courier account a call uses, for every partner whose accounts are per shop (Hello
// Service, Pick & Drop). Pure: no imports, so node --test can load it; logistics-config.ts reads
// the rows and calls this.
//
// An order with no shop (a house order) uses the house account, switched on or off as the house
// row says. A vendor shop uses its own account only while it is active, and otherwise has none.
// A vendor shop never ships on the house account.

/** The chooser's type, for pure files that take it as an argument (they cannot import it). */
export type CourierAccountChooser = typeof pickCourierAccount

export function pickCourierAccount<T extends { isActive: boolean }>(
  house: T | null,
  shopAccount: T | null,
  shopId: string | null,
): T | null {
  if (shopId === null) return house
  return shopAccount?.isActive ? shopAccount : null
}

// ── Pick & Drop: a vendor shop's own account ──────────────────────────────────

/** The same pickup defaults the house config falls back to. */
export const PND_PICKUP_DEFAULTS = {
  pickupBranch:   'KATHMANDU VALLEY',
  pickupArea:     'Kathmandu',
  pickupLocation: 'Balaju',
}

/** A ShopCourierAccount row (provider PICKNDROP), as far as the config needs it. */
export interface PndShopAccountRow {
  isActive:  boolean
  baseUrl:   string | null
  apiKey:    string | null
  apiSecret: string | null
  extra:     unknown
}

/** What the vendor config takes from the house config: its server and its parcel limits. */
export interface PndHouseDefaults {
  baseUrl:     string
  maxWeightKg: number
  maxLengthCm: number
  maxWidthCm:  number
  maxHeightCm: number
}

export interface PndAccountConfig extends PndHouseDefaults {
  accountKey:     string
  apiKey:         string
  apiSecret:      string
  pickupBranch:   string
  pickupArea:     string
  pickupLocation: string
  isActive:       boolean
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/**
 * The Pick & Drop config of vendor shop `shopId`, from the account pickCourierAccount chose (null
 * = none). No account is inactive with no keys. The base URL falls back to the platform's server
 * and the limits are always the house ones. Never reads the house keys or the env.
 */
export function pndShopConfig(account: PndShopAccountRow | null, shopId: string, house: PndHouseDefaults): PndAccountConfig {
  const extra = obj(account?.extra)
  return {
    accountKey:     shopId,
    isActive:       account?.isActive === true,
    baseUrl:        text(account?.baseUrl) || house.baseUrl,
    apiKey:         account ? text(account.apiKey) : '',
    apiSecret:      account ? text(account.apiSecret) : '',
    pickupBranch:   text(extra.pickupBranch)   || PND_PICKUP_DEFAULTS.pickupBranch,
    pickupArea:     text(extra.pickupArea)     || PND_PICKUP_DEFAULTS.pickupArea,
    pickupLocation: text(extra.pickupLocation) || PND_PICKUP_DEFAULTS.pickupLocation,
    maxWeightKg:    house.maxWeightKg,
    maxLengthCm:    house.maxLengthCm,
    maxWidthCm:     house.maxWidthCm,
    maxHeightCm:    house.maxHeightCm,
  }
}

export interface PndShopPatch {
  columns: {
    apiKey?: string; apiSecret?: string; baseUrl?: string | null; isActive?: boolean
    webhookSecret?: string; requireSignedWebhook?: boolean
  }
  extra: { pickupBranch?: string; pickupArea?: string; pickupLocation?: string }
}

/**
 * The admin's save of a shop's Pick & Drop account: only the fields the panel edits, so nothing
 * else in the body reaches the row. Strip masked secrets before calling (stripMaskedSecrets).
 */
export function parsePndShopPatch(body: unknown): PndShopPatch | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'A JSON object is required' }
  const b = body as Record<string, unknown>
  if (b.provider !== undefined && b.provider !== 'PICKNDROP') return { error: 'Only Pick & Drop accounts are saved here' }

  const out: PndShopPatch = { columns: {}, extra: {} }
  for (const f of ['apiKey', 'apiSecret', 'webhookSecret'] as const) {
    if (b[f] === undefined) continue
    if (typeof b[f] !== 'string') return { error: `${f} must be text` }
    out.columns[f] = (b[f] as string).trim()
  }
  if (b.baseUrl !== undefined) {
    if (b.baseUrl !== null && typeof b.baseUrl !== 'string') return { error: 'baseUrl must be text' }
    out.columns.baseUrl = text(b.baseUrl) || null
  }
  for (const f of ['isActive', 'requireSignedWebhook'] as const) {
    if (b[f] === undefined) continue
    if (typeof b[f] !== 'boolean') return { error: `${f} must be true or false` }
    out.columns[f] = b[f] as boolean
  }
  for (const f of ['pickupBranch', 'pickupArea', 'pickupLocation'] as const) {
    if (b[f] === undefined) continue
    if (typeof b[f] !== 'string') return { error: `${f} must be text` }
    out.extra[f] = (b[f] as string).trim()
  }
  return out
}

/**
 * Refuses a save that would leave a shop's Pick & Drop account switched on without a key or a
 * secret (every quote and booking on it would fail at the partner). `prev` is the saved row (null
 * when there is none), `columns` the parsed patch. Null when the save may go ahead.
 */
export function pndShopActivationError(
  prev: { isActive: boolean; apiKey: string | null; apiSecret: string | null } | null,
  columns: PndShopPatch['columns'],
): string | null {
  const isActive  = columns.isActive ?? prev?.isActive ?? false
  const apiKey    = columns.apiKey ?? text(prev?.apiKey)
  const apiSecret = columns.apiSecret ?? text(prev?.apiSecret)
  return isActive && (!apiKey || !apiSecret)
    ? 'Enter the Pick & Drop API key and secret before switching the account on'
    : null
}

/**
 * Whose account checks a Pick & Drop webhook, from the orders that carry its tracking id: the
 * house account when any of them is a house order or none matched (as before), else the shop.
 */
export function webhookAccountShop(orders: { shopId: string | null }[]): string | null {
  if (orders.length === 0 || orders.some(o => o.shopId === null)) return null
  return orders[0].shopId
}
