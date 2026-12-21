// Whose product video a seller may change, as the filter of the one query every seller video
// action goes through (src/lib/vendor/product-video.ts). No imports: tested with plain values.

/**
 * @param {{ vendorId: string, editShopIds: string[], bannedShopIds: string[], isPlatform?: boolean }} who
 *   editShopIds: the shops this member owns or manages ('shop.edit'); a packer's shops are not in it
 *   isPlatform: the platform's own account (staff); its shops' products need no review
 * @param {string[]} ids the products asked about
 * @returns {null | object} the Prisma `where`, or null when the caller can change no product at all
 *   (then no query is made). A product outside the filter is simply not found: another vendor's,
 *   one of a banned or archived shop or a banned vendor's shop, one Bala Pasa has blocked.
 */
export function ownProductWhere(who, ids) {
  const banned = new Set(who?.bannedShopIds ?? [])
  const shopIds = (who?.editShopIds ?? []).filter(id => typeof id === 'string' && id && !banned.has(id))
  const wanted = (ids ?? []).filter(id => typeof id === 'string' && id)
  if (!who?.vendorId || shopIds.length === 0 || wanted.length === 0) return null
  return {
    id: { in: wanted },
    // A product Bala Pasa has blocked is hidden, and takes no video.
    blockedAt: null,
    // A seller's own (SITE) product: its video is reviewed content, so it changes only through the
    // product editor and its review. This route would put it live at once, so the product is not
    // found here. The platform's own shops keep the tool on every row: staff need no review.
    ...(who.isPlatform === true ? {} : { master: 'DARAZ' }),
    shopId: { in: shopIds },
    // The vendor is named as well as the shop: a shop id alone is never enough.
    shop: { vendorId: who.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null },
  }
}

/** The same rule in the write: the row is changed only while it is still in that shop of that vendor. */
export const ownProductWrite = (who, product) => ({
  id: product.id, shopId: product.shopId, ...(who.isPlatform === true ? {} : { master: 'DARAZ' }), shop: { vendorId: who.vendorId },
})
