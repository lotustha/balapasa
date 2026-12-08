// Admin, in the browser: after a price change on the website, ask whether Daraz should get it too.

interface PushState { enabled: boolean; houseShopId: string | null }

let state: Promise<PushState> | null = null

function pushState(): Promise<PushState> {
  state ??= fetch('/api/admin/daraz/push-price')
    .then(r => (r.ok ? r.json() : { enabled: false }))
    .then(d => ({ enabled: d.enabled === true, houseShopId: typeof d.houseShopId === 'string' ? d.houseShopId : null }))
    .catch(() => ({ enabled: false, houseShopId: null }))
  return state
}

const isDarazSku = (sku?: string | null) => /^DZ-\d+$/.test(sku ?? '')

/**
 * Call after a price or sale price was saved. Does nothing for products that did not come from
 * Daraz, for products of any shop but the website's own (the house shop, or no shop at all), for
 * staff who are not admins, or when the feature is switched off in Settings → Daraz.
 * Nor for a product that follows a margin over Daraz (underMargin, from the edit page's Daraz price card):
 * pushing the website price would cancel the margin, and the push route refuses it anyway.
 * Returns the text to show the admin, or null when nothing was asked.
 */
export async function offerDarazPriceSync(
  product: { id: string; sku?: string | null; name?: string; shopId: string | null | undefined },
  underMargin?: boolean,
): Promise<string | null> {
  if (underMargin) return null
  if (!isDarazSku(product.sku)) return null
  const { enabled, houseShopId } = await pushState()
  if (!enabled) return null
  // Another shop's product carries a DZ- SKU too: it is not ours to change on Daraz.
  if (product.shopId != null && product.shopId !== houseShopId) return null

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
