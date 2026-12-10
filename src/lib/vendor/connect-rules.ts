// Which Daraz account a shop may be connected to, and from when its orders are copied.
// Pure and import-free: the callback reads the facts and these decide.
//
// One Daraz seller account belongs to one live shop. A database index (scripts/vendor/
// migrate-platform.mjs, on live seller_id) holds the same rule against two callbacks racing.

export const SELLER_TAKEN = 'This Daraz account is already connected to another shop'
export const OTHER_ACCOUNT = 'This shop is linked to a different Daraz account. Add a new shop for that account.'
export const LINK_EXPIRED = 'The Daraz connection link expired. Try again.'

export interface BindInput {
  /** The seller id already on this shop's connection (kept after a disconnect), or null. */
  shopSellerId: string | null
  incomingSellerId: string
  /** A shop whose connection is live (not DISCONNECTED) for the incoming seller, or null. */
  liveShopIdForSeller: string | null
  /** The shop being connected; null when the callback is about to create it. */
  shopId: string | null
}

export function canBind(input: BindInput): { ok: true } | { ok: false; error: string; code: 'taken' | 'other_account' } {
  if (input.shopSellerId && input.shopSellerId !== input.incomingSellerId) {
    return { ok: false, error: OTHER_ACCOUNT, code: 'other_account' }
  }
  if (input.liveShopIdForSeller && input.liveShopIdForSeller !== input.shopId) {
    return { ok: false, error: SELLER_TAKEN, code: 'taken' }
  }
  return { ok: true }
}

/**
 * Orders placed before this are not copied. A Daraz account that was connected to another shop
 * since this shop last connected it (or ever, for a new shop) starts from now, so the orders that
 * shop already copied are not copied a second time here; otherwise there is no new floor (a new
 * account gets the orders job's usual look-back, a reconnect keeps its floor and cursor). A floor
 * only moves forward (SAVE_TOKENS_SQL).
 */
export function ordersFloor(sellerSeenBefore: boolean, now: Date): Date | null {
  return sellerSeenBefore ? now : null
}

/** The callback's answer codes (?daraz_error=), in the words a seller reads. Unknown codes read as the last. */
export const DARAZ_ERRORS: Record<string, string> = {
  state: LINK_EXPIRED,
  session: 'You were signed out, or signed in as someone else, while connecting. Sign in and try again.',
  forbidden: 'You cannot connect Daraz for this shop. Ask the owner of this account.',
  denied: 'Daraz did not authorize the connection. Try again and allow access on the Daraz page.',
  exchange: 'Daraz did not accept the connection. Try again in a few minutes.',
  blocked: 'This Daraz account cannot be connected. Contact us if you think this is a mistake.',
  taken: SELLER_TAKEN,
  other_account: OTHER_ACCOUNT,
  setup: 'Connecting to Daraz is not set up on this website yet. Contact us.',
  server: 'Something went wrong while saving the connection. Nothing was saved. Try again.',
}

export function darazErrorText(code: string | null | undefined): string | null {
  if (!code) return null
  return DARAZ_ERRORS[code] ?? DARAZ_ERRORS.server
}
