// The rules of connecting a shop to a Daraz seller account from the website (Daraz's own login
// page, then back to /api/daraz/callback). Pure: the server code in src/lib/vendor/daraz-connect.ts
// reads the database and Daraz, and asks these what to do.

/** How long a "Connect Daraz" press stays valid: Daraz's login must come back within it. */
export const CONNECT_STATE_MS = 10 * 60 * 1000

/** Daraz's login page for this app, returning to `redirectUri` with `?code=&state=`. */
export function authorizeUrl({ appKey, redirectUri, state }) {
  const q = new URLSearchParams({ response_type: 'code', force_auth: 'true', redirect_uri: redirectUri, client_id: appKey, state })
  return `https://api.daraz.com.np/oauth/authorize?${q.toString()}`
}

/** The seller id and account from /auth/token/create's answer: the Nepal entry, else the first. */
export function sellerFromToken(res) {
  const list = Array.isArray(res?.country_user_info) ? res.country_user_info : []
  const pick = list.find(u => String(u?.country ?? '').toLowerCase() === 'np') ?? list[0]
  const id = pick?.seller_id
  return { sellerId: id === undefined || id === null || id === '' ? null : String(id), account: String(res?.account ?? '') }
}

/**
 * The result of a connect, as a short code for the address the callback returns to: the page shows
 * its own sentence for the code, so a link can never make the page show someone else's text.
 */
export const CONNECT_MESSAGES = {
  connected: 'Daraz is connected. Your products are being copied now; this takes a few minutes.',
  reconnected: 'Daraz is reconnected. Orders and products will sync again.',
  expired: 'That Daraz login took too long, was already used, or was started by someone else. Press Connect Daraz again.',
  signin: 'Sign in to Bala Pasa on this device first, then press Connect Daraz again.',
  cancelled: 'Daraz login was cancelled. Nothing was changed.',
  'no-seller': 'Daraz did not say which seller account this is. Try connecting again.',
  banned: 'This Daraz seller account cannot be connected to Bala Pasa.',
  different: 'That is a different Daraz account from the one this shop was connected to. To sell from another account, add a new shop from Daraz.',
  taken: 'This Daraz account is already connected to another shop on Bala Pasa.',
  closed: 'This shop or seller account cannot be connected right now.',
  failed: 'Daraz could not be reached. Try again in a few minutes.',
}

/** The page's sentence for a result code from the address, or null for anything else. */
export function connectMessage(code) {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(CONNECT_MESSAGES, code) ? CONNECT_MESSAGES[code] : null
}

/**
 * Why this Daraz account may not be connected, as a CONNECT_MESSAGES code, or null. `mode` NEW
 * makes a shop from it; RECONNECT renews an existing shop's link. `liveElsewhere`: the seller is
 * connected to another shop now. `shopSellerId`: the seller the shop was first connected to.
 * @param {{ mode: string, sellerId: string | null, banned?: boolean, liveElsewhere?: boolean, shopSellerId?: string | null }} input
 * @returns {string | null}
 */
export function connectRefusal({ mode, sellerId, banned = false, liveElsewhere = false, shopSellerId = null }) {
  if (!sellerId) return 'no-seller'
  if (banned) return 'banned'
  if (mode === 'RECONNECT' && shopSellerId && shopSellerId !== sellerId) return 'different'
  if (liveElsewhere) return 'taken'
  return null
}
