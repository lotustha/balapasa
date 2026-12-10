// A seller authorizes this app on Daraz's own page, and the code Daraz sends back is exchanged for
// the shop's tokens. Used by /api/daraz/connect (authorizeUrl) and /api/daraz/callback (exchangeCode).
//
// ── What Daraz's documentation says (checked 2026-12-10) ─────────────────────────────────────────
// Daraz runs on the Lazada Open Platform (same request signing as api.mjs). open.daraz.com's own
// documentation pages answered 404 to an unauthenticated fetch, so the facts below come from the
// Lazada platform's documentation and from a public Daraz client that lists the per-country hosts:
//
//   Lazada "Seller authorization introduction" (the document Daraz's docs mirror, docId 108260):
//     https://open.alitrip.com/docs/doc.htm?treeId=499&articleId=108260&docType=1
//     https://open.lazada.com/apps/doc/doc?nodeId=10777&docId=108260
//   Lazada API reference for /auth/token/create:
//     https://open.lazada.com/apps/doc/api?path=%2Fauth%2Ftoken%2Fcreate
//   Daraz per-country hosts (Nepal: https://api.daraz.com.np, REST https://api.daraz.com.np/rest):
//     https://github.com/foisalislambd/daraz-mcp
//
// 1. Authorize page: GET <host>/oauth/authorize with
//      response_type=code   (required, literally "code")
//      force_auth=true      (optional: asks Daraz for a fresh sign-in instead of a remembered seller)
//      redirect_uri=<url>   (required, must equal the callback registered on the app exactly)
//      client_id=<app key>  (required)
//      state=<anything>     (optional, returned unchanged on the redirect)
//    Daraz then redirects to redirect_uri with ?code=<code>&state=<state>. The code is valid for
//    30 minutes and works once.
// 2. Token: POST /auth/token/create on the REST host, signed like every other call (api.mjs), with
//    the one business parameter `code`. No access_token is sent.
// 3. Its answer, at the top level of the body: access_token, refresh_token, expires_in,
//    refresh_expires_in (what parseTokenResponse in tokens.mjs reads), account (the seller's login,
//    an email address), account_platform ("seller_center"), country, and country_user_info: a list
//    of { country, seller_id, user_id, short_code } (one entry per site the token works for; a
//    Nepal seller has one).
//
// The seller id and shop name are then read from /seller/get (data.seller_id, data.name), exactly
// as scripts/vendor/migrate-platform.mjs read them for the two house shops: the one-account-one-shop
// rule compares against the ids written that way, so both paths must agree on the source. The
// token's country_user_info is the fallback. `account` is an email address and never names a shop.
//
// NOT confirmed against a Daraz Nepal page (see AUTHORIZE_URL and NEPAL_COUNTRY below): the
// /oauth/authorize path on api.daraz.com.np (the public client shows it for api.daraz.com.bd and
// lists the Nepal host alone), and the country code Daraz Nepal uses in country_user_info.
import { darazGet, darazPost } from './api.mjs'
import { parseTokenResponse } from './tokens.mjs'

/** Daraz Nepal's seller authorize page. The one value here not read on a Daraz Nepal page: change it here only. */
export const AUTHORIZE_URL = 'https://api.daraz.com.np/oauth/authorize'

/** Daraz Nepal's code in country_user_info (a guess from the Lazada codes: sg, my, th, ...). Only the fallback uses it. */
export const NEPAL_COUNTRY = 'np'

export function authorizeUrl({ appKey, redirectUri, state, authorizeBase = AUTHORIZE_URL }) {
  if (!appKey) throw new Error('authorizeUrl: no app key')
  if (!redirectUri) throw new Error('authorizeUrl: no redirect URI')
  const params = new URLSearchParams({ response_type: 'code', force_auth: 'true', redirect_uri: redirectUri, client_id: appKey, state: state ?? '' })
  return `${authorizeBase}?${params}`
}

/** The seller id in a token answer: the Nepal entry of country_user_info, or its only entry. */
export function sellerIdFromToken(res) {
  const list = Array.isArray(res?.country_user_info) ? res.country_user_info : []
  const entry = list.find(e => String(e?.country ?? '').toLowerCase() === NEPAL_COUNTRY) ?? (list.length === 1 ? list[0] : null)
  const id = entry?.seller_id ?? entry?.user_id
  return id == null || id === '' ? null : String(id)
}

/**
 * The seller's shop name as Daraz gave it, cleaned for use as a shop name; '' when there is none
 * usable (never their login email). Empty, not a stand-in, so a reconnect that could not read the
 * name keeps the one already stored (saveTokens writes a non-empty name only).
 */
export function shopNameFromSeller(name) {
  const clean = String(name ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80)
  return clean.length >= 2 && !clean.includes('@') ? clean : ''
}

/**
 * Exchanges the code Daraz sent back for tokens and learns whose account it is.
 * Throws with a short message on any failure; nothing is stored here.
 */
export async function exchangeCode(code, { post = darazPost, get = darazGet, now = Date.now() } = {}) {
  if (!code || typeof code !== 'string') throw new Error('Daraz sent no authorization code')
  const res = await post('/auth/token/create', { code })
  const tokens = parseTokenResponse(res, now)

  // Who the account is. Best effort: the token's own list is the fallback for the id.
  let profile = {}
  try {
    profile = (await get('/seller/get', {}, { accessToken: tokens.accessToken, delays: [] }))?.data ?? {}
  } catch {
    profile = {}
  }
  const sellerId = profile.seller_id != null && profile.seller_id !== '' ? String(profile.seller_id) : sellerIdFromToken(res)
  if (!sellerId) throw new Error('Daraz did not say which seller account this is')
  return { tokens, sellerId, accountName: shopNameFromSeller(profile.name) }
}
