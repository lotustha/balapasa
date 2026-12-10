// Admin, in the browser: after a price change on the website, ask whether Daraz should get it too.
import { effectiveRule, ruleOfRow, underMargin as isUnderMargin } from '../../scripts/daraz/margin.mjs'

interface PushState { enabled: boolean; houseShopId: string | null; margin: { mode: string; value: number } }

const NO_MARGIN = { mode: 'NONE', value: 0 }

let state: Promise<PushState> | null = null

function pushState(): Promise<PushState> {
  state ??= fetch('/api/admin/daraz/push-price')
    .then(r => (r.ok ? r.json() : { enabled: false }))
    .then(d => ({
      enabled: d.enabled === true,
      houseShopId: typeof d.houseShopId === 'string' ? d.houseShopId : null,
      margin: d.margin && typeof d.margin.mode === 'string' ? { mode: d.margin.mode, value: Number(d.margin.value) || 0 } : NO_MARGIN,
    }))
    .catch(() => ({ enabled: false, houseShopId: null, margin: NO_MARGIN }))
  return state
}

const isDarazSku = (sku?: string | null) => /^DZ-\d+$/.test(sku ?? '')

/**
 * Whether the saved product follows a margin over Daraz: its own rule (price_rule, price_rule_value, as the
 * product PATCH answers them) over the shop default the push route's GET reports. Pure.
 */
export function followsMargin(
  product: { priceRule?: string | null; priceRuleValue?: number | null },
  shopDefault: { mode: string; value: number },
): boolean {
  return isUnderMargin(effectiveRule(ruleOfRow(product.priceRule ?? null, product.priceRuleValue ?? null), shopDefault))
}

/**
 * Call after a price or sale price was saved. Does nothing for products that did not come from
 * Daraz, for products of any shop but the website's own (the house shop, or no shop at all), for
 * staff who are not admins, or when the feature is switched off in Settings → Daraz.
 * Nor for a product that follows a margin over Daraz: pushing the website price would cancel the margin, and
 * the push route refuses it anyway. `underMargin` says so when the caller knows (the edit page's Daraz price
 * card); left out, it is worked out from the product's own rule and the shop default (followsMargin).
 * `ask` puts the question to the admin (the page's confirm dialog) and answers true to push.
 * Returns what happened, for the page to show, or null when nothing was asked or the admin said no.
 */
export async function offerDarazPriceSync(
  product: { id: string; sku?: string | null; name?: string; shopId: string | null | undefined; priceRule?: string | null; priceRuleValue?: number | null },
  underMargin: boolean | undefined,
  ask: (productName: string | undefined) => Promise<boolean>,
): Promise<DarazSyncOutcome | null> {
  if (underMargin) return null
  if (!isDarazSku(product.sku)) return null
  const { enabled, houseShopId, margin } = await pushState()
  if (!enabled) return null
  // Another shop's product carries a DZ- SKU too: it is not ours to change on Daraz.
  if (product.shopId != null && product.shopId !== houseShopId) return null
  if (underMargin === undefined && followsMargin(product, margin)) return null

  if (!(await ask(product.name))) return null

  try {
    const res = await fetch('/api/admin/daraz/push-price', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: product.id }),
    })
    const data = await res.json().catch(() => ({}))
    return darazSyncOutcome(res.ok, data, res.status)
  } catch (e) {
    return { ok: false, title: 'Daraz was not updated', lines: [e instanceof Error ? e.message : String(e)] }
  }
}

/** What a price push did, as the page shows it: a title and one line per shop or reason. */
export interface DarazSyncOutcome { ok: boolean; title: string; lines: string[] }

/** The push route's answer as a DarazSyncOutcome. `summary` is 'Shop: result | Shop: result'. Pure. */
export function darazSyncOutcome(ok: boolean, data: { summary?: unknown; error?: unknown }, status: number): DarazSyncOutcome {
  if (data.summary) {
    const lines = String(data.summary).split(' | ').map(l => l.trim()).filter(Boolean)
    return ok
      ? { ok: true, title: 'Price updated on Daraz', lines }
      : { ok: false, title: 'Daraz was not fully updated', lines }
  }
  return { ok: false, title: 'Daraz was not updated', lines: [typeof data.error === 'string' && data.error ? data.error : `HTTP ${status}`] }
}

/** True when any price field differs between what was loaded and what is being saved. */
export function priceChanged(
  before: { price?: unknown; salePrice?: unknown; salePriceStartsAt?: unknown; salePriceExpiresAt?: unknown },
  after: { price?: unknown; salePrice?: unknown; salePriceStartsAt?: unknown; salePriceExpiresAt?: unknown },
): boolean {
  const num = (v: unknown) => (v === '' || v == null ? 0 : Number(v))
  const time = (v: unknown) => (v ? new Date(String(v)).getTime() : 0)
  return num(before.price) !== num(after.price) || num(before.salePrice) !== num(after.salePrice)
    || (num(after.salePrice) > 0 && (time(before.salePriceStartsAt) !== time(after.salePriceStartsAt) || time(before.salePriceExpiresAt) !== time(after.salePriceExpiresAt)))
}
