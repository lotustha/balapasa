// Who owns a product staff make or change in the admin form, decided from its SKU. Pure and
// import-free, so node --test runs it; the staff product routes (POST /api/products and
// PATCH /api/products/[id]) apply what it hands back.
//
// A SKU starting with DZ- is the Daraz copy's, as SITE_MASTERS_SQL decides for existing rows: the
// copy keeps that row's price and stock in step (master DARAZ). Any other row is made here (master
// SITE), and the copy leaves it alone. A product made here cannot hold a variant with a DZ- SKU, or
// the copy would stop updating the Daraz product that SKU belongs to.

export const DZ_VARIANT_SKU = 'A variant SKU starting with DZ- belongs to a Daraz product. Give the product a DZ- SKU too, or change the variant SKU.'

/** True for a SKU the Daraz copy owns. */
export function isDarazSku(sku: unknown): boolean {
  return typeof sku === 'string' && sku.startsWith('DZ-')
}

type Answer = { ok: true; master?: 'DARAZ' | 'SITE' } | { ok: false; error: string }

const variantRefusal = (productSku: unknown, variantSkus: readonly unknown[]): Answer | null =>
  !isDarazSku(productSku) && variantSkus.some(isDarazSku) ? { ok: false, error: DZ_VARIANT_SKU } : null

/** A product staff make: its master follows the SKU's prefix. */
export function staffCreateMaster(sent: { sku: unknown; variantSkus: readonly unknown[] }): { ok: true; master: 'DARAZ' | 'SITE' } | { ok: false; error: string } {
  const refused = variantRefusal(sent.sku, sent.variantSkus)
  if (refused && !refused.ok) return refused
  return { ok: true, master: isDarazSku(sent.sku) ? 'DARAZ' : 'SITE' }
}

/**
 * A change staff make. `sent.sku` and `sent.variantSkus` are undefined when the form did not send
 * them. The master is written (`master` set) only when the SKU changes: to DARAZ for a DZ- SKU,
 * else to SITE, unless the row has a Daraz item id (then it stays the copy's, as SITE_MASTERS_SQL
 * keeps it). The variant rule is checked when the SKU or the variants are sent, against the SKU
 * and the variants the product will have after the save.
 */
export function staffPatchMaster(
  saved: { sku: string | null; darazItemId: string | null; variantSkus: readonly (string | null)[] },
  sent: { sku?: unknown; variantSkus?: readonly unknown[] },
): Answer {
  const skuSent = sent.sku !== undefined
  const sku = skuSent ? (sent.sku || null) : saved.sku
  if (skuSent || sent.variantSkus !== undefined) {
    const refused = variantRefusal(sku, sent.variantSkus ?? saved.variantSkus)
    if (refused) return refused
  }
  if (!skuSent || sku === saved.sku) return { ok: true }
  return { ok: true, master: isDarazSku(sku) || saved.darazItemId ? 'DARAZ' : 'SITE' }
}
