// The Daraz switches from Settings → Daraz. Stored as one JSON value in app_settings and read by
// every Daraz job at the start of each run, so a switch takes effect on the next run with no deploy.
// Pure on purpose: the admin settings page imports this file too. Its one import, margin.mjs, is pure and
// imports nothing.
import { parseDefault } from './margin.mjs'

export const CONTROL_KEY = 'DARAZ_CONTROL_JSON'

export const CONTROL_DEFAULTS = {
  // Website catalog ← TrendWave Daraz shop (scripts/daraz/daily-sync.mjs)
  websiteSync: true,
  websitePrices: true,
  websiteNewProducts: true,
  websiteHideRemoved: true,
  websiteVariants: true,
  // Copy Daraz quantities and sell out with them. Off: imported products are always orderable.
  websiteStock: true,
  priceHoldPercent: 20,
  homepageFlags: true,
  categoryArt: true,
  copyImages: true,
  // Bala Pasa Daraz shop ← TrendWave Daraz shop (scripts/daraz/mirror-sync.mjs)
  mirrorSync: true,
  mirrorPrices: true,
  mirrorStock: true,
  mirrorNewListings: true,
  mirrorSoldOut: true,
  // Website → Daraz: after an admin changes a price on the website, offer to set it on Daraz too
  // (scripts/daraz/push-price.mjs, both shops).
  websitePricePush: true,
  // Daraz orders copied into the admin panel (scripts/daraz/orders-sync.mjs)
  ordersSync: true,
  ordersBalapasa: true,
  ordersTrendwave: true,
  ordersAlert: true,
  // Show the Daraz page in the admin menu.
  showDarazMenu: true,
  // WhatsApp summary after a run that changed something. Failure alerts are always sent.
  notifyChanges: true,
  // The house shop's website price over Daraz (margin.mjs): NONE, AMOUNT (rupees) or PERCENT. A product's
  // own rule replaces it. Read and written as a pair.
  marginMode: 'NONE',
  marginValue: 0,
}

const MARGIN_KEYS = new Set(['marginMode', 'marginValue'])

const HOLD_MIN = 1
const HOLD_MAX = 500

/** Settings JSON → a complete controls object. Anything missing or malformed keeps its default. */
export function parseControls(raw) {
  let saved = {}
  try { saved = raw ? JSON.parse(raw) : {} } catch { saved = {} }
  if (!saved || typeof saved !== 'object') saved = {}
  const out = { ...CONTROL_DEFAULTS }
  for (const key of Object.keys(CONTROL_DEFAULTS)) {
    if (MARGIN_KEYS.has(key)) continue
    if (key === 'priceHoldPercent') {
      const n = Number(saved[key])
      if (Number.isFinite(n)) out[key] = Math.min(HOLD_MAX, Math.max(HOLD_MIN, Math.round(n)))
    } else if (typeof saved[key] === 'boolean') {
      out[key] = saved[key]
    }
  }
  // Both margin keys together: either is missing or wrong, both keep their defaults.
  const margin = parseDefault(saved.marginMode, saved.marginValue)
  if (!margin.error) { out.marginMode = margin.mode; out.marginValue = margin.value }
  return out
}

/**
 * The controls JSON the general settings save may store: what was sent, with the margin pair as it is saved now.
 * The default margin has one writer, POST /api/admin/daraz/margin, which previews, reprices and records the
 * change. A settings page holding an older copy (another tab, another admin, a load that failed) must not write
 * its marginMode / marginValue back with an unrelated switch: the next sync would reprice every follower.
 *   incoming  the JSON text the page sent      stored  the saved JSON text, or null
 * → JSON text. The pair is the stored one, or absent when nothing valid is stored. Text that is not a JSON
 *   object is answered as an object holding only the stored pair.
 */
export function keepStoredMargin(incoming, stored) {
  const objectOf = raw => {
    try {
      const v = raw ? JSON.parse(raw) : {}
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
    } catch { return {} }
  }
  const rest = { ...objectOf(incoming) }
  delete rest.marginMode
  delete rest.marginValue
  const saved = objectOf(stored)
  const margin = parseDefault(saved.marginMode, saved.marginValue)
  return JSON.stringify(margin.error ? rest : { ...rest, marginMode: margin.mode, marginValue: margin.value })
}

/** Reads the switches with a pg client. A read failure returns the defaults (everything on). */
export async function loadControls(db) {
  try {
    const row = (await db.query('SELECT value FROM app_settings WHERE key = $1', [CONTROL_KEY])).rows[0]
    return parseControls(row?.value)
  } catch {
    return parseControls(null)
  }
}

/** Removes from a website sync plan (plan-sync.mjs) the parts that are switched off.
 *  Returns the trimmed plan and the names of what was left out, for the run summary. */
export function limitSitePlan(plan, c) {
  const off = []
  const out = { ...plan }
  if (!c.websitePrices) {
    off.push('prices')
    out.priceChanges = []
    out.variantChanges = out.variantChanges.map(v => ({ ...v, priceUpdates: [] }))
  }
  if (!c.websiteNewProducts) { off.push('new products'); out.create = [] }
  if (!c.websiteHideRemoved) { off.push('hiding removed products'); out.deactivate = []; out.reactivate = [] }
  if (!c.websiteVariants) {
    off.push('variant changes')
    // Variant prices are prices: they stay if only the variant switch is off.
    out.variantChanges = out.variantChanges
      .filter(v => v.priceUpdates.length)
      .map(v => ({ ...v, create: [], deactivate: [], reactivate: [], structural: false }))
  }
  return { plan: out, off }
}

/** Removes from a shop mirror plan (mirror-plan.mjs) the parts that are switched off. */
export function limitMirrorPlan(plan, c) {
  const off = []
  const out = { ...plan }
  if (!c.mirrorPrices || !c.mirrorStock) {
    if (!c.mirrorPrices) off.push('prices')
    if (!c.mirrorStock) off.push('stock')
    out.updates = plan.updates.flatMap(u => {
      const priceChanged = u.changed.some(k => k !== 'quantity')
      const stockChanged = u.changed.includes('quantity')
      const keepPrice = c.mirrorPrices && priceChanged
      const keepStock = c.mirrorStock && stockChanged
      if (!keepPrice && !keepStock) return []
      const next = { ...u, changed: u.changed.filter(k => (k === 'quantity' ? keepStock : keepPrice)) }
      // The update call always carries a quantity, so an unwanted stock change sends the current one.
      if (!keepStock) next.quantity = u.old.quantity
      // Without a price the payload carries the quantity alone.
      if (!keepPrice) { next.price = null; next.salePrice = null }
      return [next]
    })
  }
  if (!c.mirrorNewListings) { off.push('new listings'); out.create = [] }
  if (!c.mirrorSoldOut) { off.push('marking removed products sold out'); out.soldOut = [] }
  return { plan: out, off }
}
