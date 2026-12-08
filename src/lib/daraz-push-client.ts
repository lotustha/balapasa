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
 * Returns the text to show the admin, or null when nothing was asked.
 */
export async function offerDarazPriceSync(
  product: { id: string; sku?: string | null; name?: string; shopId: string | null | undefined; priceRule?: string | null; priceRuleValue?: number | null },
  underMargin?: boolean,
): Promise<string | null> {
  if (underMargin) return null
  if (!isDarazSku(product.sku)) return null
  const { enabled, houseShopId, margin } = await pushState()
  if (!enabled) return null
  // Another shop's product carries a DZ- SKU too: it is not ours to change on Daraz.
  if (product.shopId != null && product.shopId !== houseShopId) return null
  if (underMargin === undefined && followsMargin(product, margin)) return null

  const yes = window.confirm(
    `Also update this price on Daraz?\n\n${product.name ? `${product.name.slice(0, 80)}\n\n` : ''}` +
    'OK: the TrendWave and Bala Pasa Daraz shops get the same price now.\n' +
    'Cancel: only the website changes, and the next Daraz sync will bring the Daraz price back to the website.',
  )
  if (!yes) return null

  try {
    const res = await fetch('/api/admin/daraz/push-price', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: product.id }),
    })
    const data = await res.json().catch(() => ({}))
    if (data.summary) return `${res.ok ? 'Daraz updated.' : 'Daraz was NOT fully updated.'}\n${String(data.summary).replace(/ \| /g, '\n')}`
    return `Daraz was not updated: ${data.error ?? `HTTP ${res.status}`}`
  } catch (e) {
    return `Daraz was not updated: ${e instanceof Error ? e.message : String(e)}`
  }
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
