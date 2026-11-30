// What assign-products.mjs still has to do, worked out from what already exists. Pure, so the
// "safe to run any number of times" promise is tested and not just hoped for.

/** The tier the house shop is given by the backfill. One line to change if the owner decides otherwise. */
export const HOUSE_TIER = 'TOP'

/** The platform's second Daraz shop: its orders are handled here, its catalog is not copied. */
export const MIRROR_SHOP_SLUG = 'balapasa'

export const NO_PLATFORM_MESSAGE =
  'No platform vendor in this database: nothing assigned, the store stays in single-seller mode. ' +
  'Run scripts/vendor/migrate-platform.mjs first if this store should have shops.'

/**
 * What to say when products with no shop are counted after the commit. The run itself left
 * none (it would have rolled back), so these were created meanwhile, by the build still
 * serving during a deploy. Not a failure: the storefront reads a product with no shop as the
 * house shop's, and the script's exit code stays 0 so the deploy goes on to the new build.
 */
export function leftoverWarning(count) {
  if (!(count > 0)) return null
  return `WARNING: ${count} product${count === 1 ? ' was' : 's were'} created with no shop while this ran. ` +
    "The storefront treats it as the house shop's; the next run gives it one."
}

/**
 * state: {
 *   platformVendor: boolean,
 *   house:  null | { id, backfilledAt: Date | null },    // the platform vendor's `trendwave` shop
 *   mirror: null | { id, backfilledAt: Date | null },    // the platform vendor's `balapasa` shop
 *   unowned: number,            // products with no shop
 *   missingItemIds: number,     // products whose SKU is DZ-<digits> and whose Daraz item id is empty
 *   missingSkuIds: number,      // variants whose SKU is DZ-<digits> and whose Daraz SKU id is empty
 *   oldestProductAt: Date | null,
 * }
 *
 * A shop's settings are planned only while its backfill time is empty, and the statement that
 * writes them also writes that time. So an admin's later changes are never undone, and if the
 * columns are ever lost (a rollback through an old schema) the settings are written again.
 */
export function planAssignment(state) {
  if (!state.platformVendor || !state.house) return [{ type: 'nothing', reason: NO_PLATFORM_MESSAGE }]
  const actions = []
  if (!state.house.backfilledAt) actions.push({ type: 'house-settings', publicSince: state.oldestProductAt ?? null })
  if (state.mirror && !state.mirror.backfilledAt) actions.push({ type: 'mirror-settings' })
  if (state.unowned > 0) actions.push({ type: 'assign-products', count: state.unowned })
  if (state.missingItemIds > 0 || state.missingSkuIds > 0) {
    actions.push({ type: 'fill-daraz-ids', products: state.missingItemIds, variants: state.missingSkuIds })
  }
  return actions
}
