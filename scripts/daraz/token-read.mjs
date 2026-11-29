// A shop's Daraz access token, for reading only.
//
// This is the reader the web process uses to print. It looks at the stored token and hands it
// over or says why it cannot; it has no path to renewal. Renewing rotates the refresh token, so
// it stays with the one job that owns it: nothing here looks at the renew flag, calls Daraz, or
// changes a row. A token that the job renews while a print is running is simply read again.
import { loadConnection } from './connections.mjs'

/** A token this close to its end is treated as already expired: a request started now may outlive it. */
export const EXPIRY_MARGIN_MS = 60_000

const no = code => ({ ok: false, code })

/**
 * Whether a connection (as loadConnection returns it) holds a token that can be used right now.
 * → { ok: true, accessToken } | { ok: false, code: 'NOT_CONNECTED' | 'REAUTH_NEEDED' | 'EXPIRED' }
 */
export function readableToken(connection, now) {
  if (!connection?.tokens || connection.status === 'DISCONNECTED') return no('NOT_CONNECTED')
  if (connection.status === 'REAUTH_NEEDED') return no('REAUTH_NEEDED')
  if (connection.tokens.expiresAt - now <= EXPIRY_MARGIN_MS) return no('EXPIRED')
  return { ok: true, accessToken: connection.tokens.accessToken }
}

const MESSAGES = {
  NOT_CONNECTED: 'This shop is not connected to Daraz',
  REAUTH_NEEDED: 'This shop must authorize the app on Daraz again',
  EXPIRED: 'The Daraz access token for this shop has expired',
}

/**
 * Access token for a shop, by shop id: one SELECT and nothing else. Throws an Error whose .code is
 * NOT_CONNECTED, REAUTH_NEEDED or EXPIRED; a missing or wrong token key throws as loadConnection
 * throws it, with no code, so it is never mistaken for a shop that is not connected.
 */
export async function readAccessToken(db, shopId, now = Date.now()) {
  const read = readableToken(await loadConnection(db, { shopId }), now)
  if (read.ok) return read.accessToken
  throw Object.assign(new Error(MESSAGES[read.code]), { code: read.code })
}
