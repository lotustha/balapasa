// What migrate-platform.mjs still has to do, worked out from what already exists. Pure, so the
// "safe to run twice" promise is tested and not just hoped for.

export const PLATFORM_SHOPS = [
  { slug: 'trendwave', name: 'TrendWave', control: 'ordersTrendwave' },
  { slug: 'balapasa', name: 'Bala Pasa', control: 'ordersBalapasa' },
]

/**
 * state: {
 *   vendor: null | { id },
 *   shops: { [slug]: null | { id, hasTokens } },
 *   legacy: { [slug]: { tokens: boolean, cursor: boolean } },   // app_settings rows or env tokens
 *   unassignedOrders: { [slug]: number },                       // marketplace_orders with no shop_id
 *   controls: { ordersBalapasa, ordersTrendwave },
 *   indexExists: boolean,
 * }
 */
export function planMigration(state) {
  const actions = []
  if (!state.vendor) actions.push({ type: 'create-vendor' })
  for (const { slug, name, control } of PLATFORM_SHOPS) {
    const shop = state.shops[slug]
    // A shop is only ever paused here at the moment it is created: a later run must not undo
    // somebody resuming it.
    if (!shop) actions.push({ type: 'create-shop', slug, name, status: state.controls[control] === false ? 'PAUSED' : 'ACTIVE' })
    if (!shop?.hasTokens && state.legacy[slug]?.tokens) actions.push({ type: 'connect', slug })
    if (state.unassignedOrders[slug] > 0) actions.push({ type: 'backfill-orders', slug })
  }
  if (!state.indexExists) actions.push({ type: 'create-index' })
  return actions
}

/** Whether `--reconnect <slug>` can go ahead: the shop exists and fresh tokens are in the environment. */
export function reconnectCheck({ shopExists, envTokens }) {
  if (!shopExists) return { ok: false, error: 'no such platform shop' }
  if (!envTokens) return { ok: false, error: 'put the new tokens in .env.local first (DARAZ_* for trendwave, DARAZ_SHOP2_* for balapasa)' }
  return { ok: true }
}

/** The old settings rows may go once both shops have completed a sync from their own connection. */
export function dropLegacyAllowed(connections) {
  return PLATFORM_SHOPS.every(({ slug }) => {
    const c = connections[slug]
    return Boolean(c && c.status === 'CONNECTED' && c.connectedAt && c.lastSyncAt
      && new Date(c.lastSyncAt).getTime() > new Date(c.connectedAt).getTime())
  })
}
