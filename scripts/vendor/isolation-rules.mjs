/**
 * Two small rules of the isolation check (isolation-check.mjs), kept apart so they can be tested:
 * what a product in a public list must look like for the customer apps to parse it, and whether
 * the check may place its test orders without anything sending a message. Pure, no imports.
 */

/**
 * Settings that make a placed or confirmed order send something: a WhatsApp message to the
 * order's phone, an email to the shop's own addresses. The check sets them aside (renames the
 * key) while it places orders and puts them back when it ends.
 */
export const PARK_KEYS = ['WHATSAPP_ACCESS_TOKEN', 'ORDER_NOTIFICATION_EMAIL', 'LOW_STOCK_NOTIFICATION_EMAIL']

/** What a set-aside setting's key starts with. */
export const PARKED_PREFIX = 'isocheck-parked:'

const isSet = value => typeof value === 'string' && value.trim() !== '' && !value.trim().startsWith('your-')

/**
 * Why the check must not place test orders here, or null when it may. `settingKeys` are the keys
 * of app_settings as they are now, after the setting aside; `env` is what the app's own
 * environment file holds. Nothing in the environment can be set aside from outside the app, and
 * the push settings are remembered by the app for half a minute, so both refuse. `keys` is the
 * list the caller set aside (default: all of PARK_KEYS); the checkout characterization sets aside
 * the WhatsApp token only, because it records the two mail settings, pointed at a test address.
 */
export function quietRefusal({ env, settingKeys, keys: parked = PARK_KEYS }) {
  const keys = new Set(settingKeys)
  for (const key of parked) {
    if (keys.has(key)) return `${key} is still in app_settings: it was not set aside`
  }
  if (isSet(env.WHATSAPP_ACCESS_TOKEN)) return 'WHATSAPP_ACCESS_TOKEN is set in the environment: an order would message its phone number'
  if (isSet(env.WA_NOTIFY_URL) && isSet(env.WA_NOTIFY_TOKEN)) return 'WA_NOTIFY_URL is set in the environment: an order would alert the WhatsApp bot'
  if (isSet(env.FCM_PRIVATE_KEY) || keys.has('FCM_PRIVATE_KEY')) return 'FCM_PRIVATE_KEY is set: an order would push to staff phones'
  return null
}

/** The tier names. A tier orders lists; no customer is ever shown one. */
export const TIER_WORDS = ['Top seller', 'Trusted seller', 'Rising seller', 'New seller']

/**
 * The tier name a public body carries, or null: one of the labels as words of their own (any
 * case), or a `tier` key. A page sends its data with the quotes escaped, which is still a key.
 */
export function tierNameIn(text) {
  for (const words of TIER_WORDS) {
    if (new RegExp(`\\b${words}\\b`, 'i').test(text)) return words
  }
  return /\\?"tier\\?"/.test(text) ? '"tier"' : null
}

const SHOP_PRIVATE_KEYS = [
  'pickupAddress', 'pickup_address', 'pricePercent', 'price_percent', 'dailyOrderLimit', 'daily_order_limit',
  'tokensEnc', 'tokens_enc', 'accessToken', 'refreshToken',
]

/**
 * The private thing of a shop that a public body carries, or null: a key that is never public,
 * or one of `values` (a pickup address, a phone number, an admin's note) under any key. With
 * `json`, the body is a JSON answer about shops, where a `phone` or `notes` key is private too;
 * a page is not asked that, because every page carries the store's own phone number.
 */
export function shopPrivateIn(text, { values = [], json = false } = {}) {
  for (const key of SHOP_PRIVATE_KEYS) if (text.includes(key)) return key
  for (const value of values) if (typeof value === 'string' && value !== '' && text.includes(value)) return value
  if (json) for (const key of ['"phone"', '"notes"']) if (text.includes(key)) return key
  return null
}

/**
 * The in-stock products a list shows below a sold-out one; an empty list is what a ranked list
 * must give. Null when the sold-out product is not in the list, which proves nothing.
 */
export function inStockBelow(ids, soldOutId, inStockIds) {
  const at = ids.indexOf(soldOutId)
  if (at < 0) return null
  const inStock = new Set(inStockIds)
  return ids.slice(at + 1).filter(id => inStock.has(id))
}

/**
 * Whether the check asks the server the same thing once more. Only a read answered with 500, and
 * only once: "next dev" answers one request with 500 when it has to compile a route again, and a
 * read can be repeated without changing anything. A write is never sent twice. The check prints
 * every address it asked twice, so a real fault that comes and goes is not hidden.
 */
export function asksAgain({ method, status, tries }) {
  return method === 'GET' && status === 500 && tries === 1
}

// ── Shop appearance ─────────────────────────────────────────────────────────

/**
 * What the upload route answers, word for word (src/lib/catalog/shop-image.ts; a test reads that
 * file so the two cannot drift apart).
 */
export const UPLOAD_SENTENCES = {
  type: 'Use a JPG, PNG or WebP picture.',
  tooLarge: 'This picture is too large. Make it smaller than 6000 by 4000 pixels.',
  busy: 'Another picture is being processed. Try again in a moment.',
  tooMany: 'Too many uploads for this shop. Try again in an hour.',
  tooBigLogo: 'This file is larger than 2 MB.',
  tooSmallLogo: 'This picture is too small. A logo needs at least 256 by 256 pixels.',
}

/**
 * The look field of a shop (accent, banner, pageTemplate) that a public body carries as a key, or
 * null. A page carries its data with the quotes escaped, which is still a key. Every page also
 * carries the store's own theme and announcement strip, whose `accent` (a colour, the second
 * half of the wordmark) and `banner` (an object) are not a shop's, so a shop's fields are told by
 * their shape: `pageTemplate` anywhere; `banner` with a text or null value; `accent` right after
 * a shop's `logo` (the order of the public shop select) or with a null value.
 */
export function lookFieldIn(text) {
  const q = '\\\\?"' // a quote, escaped or not
  const value = `(?:null|${q}[^"\\\\]*${q})` // null or a plain text value
  if (new RegExp(`${q}pageTemplate${q}\\s*:`).test(text)) return 'pageTemplate'
  if (new RegExp(`${q}banner${q}\\s*:\\s*${value}`).test(text)) return 'banner'
  if (new RegExp(`${q}logo${q}\\s*:\\s*${value}\\s*,\\s*${q}accent${q}\\s*:`).test(text)) return 'accent'
  if (new RegExp(`${q}accent${q}\\s*:\\s*null`).test(text)) return 'accent'
  return null
}

/** The bare file names of one shop's pictures of one kind ('shop-<id>-<kind>-...'). */
export function filesOf(files, shopId, kind) {
  return files.filter(f => f.startsWith(`shop-${shopId}-${kind}-`))
}

/** The file names in `after` that were not in `before`. */
export function addedFiles(before, after) {
  const had = new Set(before)
  return after.filter(f => !had.has(f))
}

/** What is wrong with a stored picture's metadata (as sharp reads it), or null. */
export function storedFault(meta, { width, height }) {
  if (meta.format !== 'webp') return `stored as ${meta.format}, not webp`
  if (meta.width !== width || meta.height !== height) return `stored at ${meta.width} by ${meta.height}, not ${width} by ${height}`
  for (const key of ['exif', 'icc', 'xmp', 'iptc']) if (meta[key]) return `stored with ${key} metadata`
  return null
}

/**
 * Two uploads sent at the same moment, as { status, error }: at least one is accepted, and the
 * other is accepted too (after it) or turned away as busy. Anything else is named.
 */
export function pairFault(a, b) {
  const fine = r => r.status === 200 || (r.status === 429 && r.error === UPLOAD_SENTENCES.busy)
  for (const r of [a, b]) if (!fine(r)) return `an answer was ${r.status}${r.error ? ` "${r.error}"` : ''}`
  if (a.status !== 200 && b.status !== 200) return 'neither upload was accepted'
  return null
}

const isText = value => typeof value === 'string'
const isWhole = value => typeof value === 'number' && Number.isInteger(value)

/**
 * What is wrong with one product of a public list, or null. A price that is not a number above
 * zero, a stock or review count that is not a whole number, or a null inside `images` or `tags`
 * stops the customer app's whole screen from parsing. `short` is the lookup by slugs, which
 * sends neither stock nor tags.
 */
export function shapeFault(product, { short = false } = {}) {
  if (!product || typeof product !== 'object') return 'not an object'
  const say = what => `${product.id ?? '(no id)'}: ${what}`
  if (typeof product.price !== 'number' || !(product.price > 0)) return say(`price is ${JSON.stringify(product.price)}`)
  if (!isWhole(product.reviewCount)) return say(`reviewCount is ${JSON.stringify(product.reviewCount)}`)
  if (!Array.isArray(product.images) || !product.images.every(isText)) return say('images is not a list of text')
  if (short) return null
  if (!isWhole(product.stock)) return say(`stock is ${JSON.stringify(product.stock)}`)
  if (!Array.isArray(product.tags) || !product.tags.every(isText)) return say('tags is not a list of text')
  return null
}

// ── Vendor selling ──────────────────────────────────────────────────────────

/** What a packer is never sent: commission, settlement, credit and money totals. */
export const PACKER_FORBIDDEN_KEYS = ['commissionPaisa', 'subtotal', 'settlement', 'balancePaisa', 'heldPaisa']

/** The first key of PACKER_FORBIDDEN_KEYS anywhere in a parsed JSON body, at any depth, or null. */
export function packerKeyIn(body) {
  if (!body || typeof body !== 'object') return null
  for (const [key, value] of Object.entries(body)) {
    if (PACKER_FORBIDDEN_KEYS.includes(key)) return key
    const below = packerKeyIn(value)
    if (below) return below
  }
  return null
}

const SEALED_COLUMNS = ['credentialsEnc', 'credentials_enc', 'webhookSecretEnc', 'webhook_secret_enc']

/** A sealed courier column named in a body, under either spelling, or null. */
export function sealedColumnIn(text) {
  return SEALED_COLUMNS.find(key => text.includes(key)) ?? null
}

/** The statuses an order of the customer apps can have (the OrderStatus enum). */
export const ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED']

const isNumber = value => typeof value === 'number' && Number.isFinite(value)

/**
 * What is wrong with one order of GET /api/orders for an app that knows nothing of sellers, or
 * null: the figures are numbers, the items have an id, a name, a price and a whole quantity, the
 * status is one of the six, and nothing says what the seller pays or where the order stands for it.
 */
export function appOrderFault(order) {
  if (!order || typeof order !== 'object') return 'not an object'
  const say = what => `${order.id ?? '(no id)'}: ${what}`
  for (const key of Object.keys(order)) {
    if (/^commission/.test(key) || key === 'settlement' || key === 'stage') return say(`carries ${key}`)
  }
  for (const key of ['subtotal', 'deliveryCharge', 'total']) if (!isNumber(order[key])) return say(`${key} is ${JSON.stringify(order[key])}`)
  if (!ORDER_STATUSES.includes(order.status)) return say(`status is ${JSON.stringify(order.status)}`)
  if (!Array.isArray(order.items) || !order.items.length) return say('items is not a list')
  for (const item of order.items) {
    if (typeof item?.id !== 'string') return say('an item has no id')
    if (typeof item.name !== 'string') return say('an item has no name')
    if (!isNumber(item.price)) return say(`an item's price is ${JSON.stringify(item.price)}`)
    if (!isWhole(item.quantity)) return say(`an item's quantity is ${JSON.stringify(item.quantity)}`)
  }
  return null
}

/** The first marker a body carries as typed, JSON-escaped or URL-encoded, or null. */
export function markerIn(text, markers) {
  for (const m of markers) {
    if (typeof m !== 'string' || m === '') continue
    if (text.includes(m) || text.includes(JSON.stringify(m).slice(1, -1)) || text.includes(encodeURIComponent(m))) return m
  }
  return null
}

const PUBLIC_ORDER_KEYS = ['id', 'customerName', 'address', 'phone', 'email']

/** The keys of a parsed public answer, at any depth, that name a vendor order's row or its customer. */
export function publicOrderKeysIn(body, found = new Set()) {
  if (body && typeof body === 'object') {
    for (const [key, value] of Object.entries(body)) {
      if (!Array.isArray(body) && PUBLIC_ORDER_KEYS.includes(key)) found.add(key)
      publicOrderKeysIn(value, found)
    }
  }
  return [...found]
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

/**
 * A valid one-pixel PNG of one colour (an invented payment slip), built here so no binary file
 * sits in the repository. `deflate` is node:zlib's deflateSync, handed in so this file imports nothing.
 */
export function pngPixel([r, g, b], deflate) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, sum])
  }
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]) // 1 by 1, 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflate(Buffer.from([0, r, g, b]))), chunk('IEND', Buffer.alloc(0)),
  ])
}
