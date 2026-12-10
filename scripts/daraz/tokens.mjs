// Daraz access tokens for a shop.
//
// They live sealed on the shop's row in daraz_connections (connections.mjs). The platform's own
// two shops used to keep theirs in app_settings (daraz.tokens.<slug>), seeded from the environment
// (DARAZ_ACCESS_TOKEN / DARAZ_REFRESH_TOKEN / *_EXPIRES_AT); those are still read when a shop has
// no connection yet, so the jobs keep working until scripts/vendor/migrate-platform.mjs has run.
//
// Renewing rotates the refresh token, so only ONE place may do it: the server sets DARAZ_TOKEN_RENEW=1.
// A developer machine without that flag only ever reads, and cannot rotate production's token away.
import { darazPost } from './api.mjs'
import { loadConnection, renewTokens, markReauthNeeded } from './connections.mjs'
import { sendReauthEmailOnce } from './reauth-email.mjs'

/** The refresh token is dead: mark the connection, and tell the seller once (never a platform shop). */
export async function reauthNeeded(db, shopId, { send = sendReauthEmailOnce } = {}) {
  await markReauthNeeded(db, shopId)
  await send(db, shopId)
}

const RENEW_WITHIN_MS = 7 * 24 * 60 * 60 * 1000
const keyFor = shop => `daraz.tokens.${shop}`

export function parseTokenResponse(res, now) {
  if (!res?.access_token) throw new Error('token response has no access_token')
  if (!res.refresh_token) throw new Error('token response has no refresh_token')
  const expiresIn = Number(res.expires_in)
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw new Error('token response has no usable expires_in')
  const refreshIn = Number(res.refresh_expires_in)
  return {
    accessToken: res.access_token,
    refreshToken: res.refresh_token,
    expiresAt: now + expiresIn * 1000,
    refreshExpiresAt: Number.isFinite(refreshIn) && refreshIn > 0 ? now + refreshIn * 1000 : 0,
  }
}

// 'use' | 'renew' | 'expired' (cannot renew here) | 'reauthorize' (refresh token is dead too)
export function chooseToken(tokens, now, canRenew) {
  if (tokens.expiresAt - now >= RENEW_WITHIN_MS) return 'use'
  if (!canRenew) return tokens.expiresAt > now ? 'use' : 'expired'
  if (tokens.refreshExpiresAt && tokens.refreshExpiresAt <= now) return 'reauthorize'
  return 'renew'
}

/** Where a shop's tokens are read from: 'connection' | 'legacy' (app_settings) | 'env' | null. */
export function pickSource({ connection, legacyRow, env }) {
  if (connection?.tokens) return 'connection'
  if (legacyRow) return 'legacy'
  if (env) return 'env'
  return null
}

/**
 * Where a renewed token is written. Renewing rotates the refresh token, so while a shop's old
 * settings row still exists it is kept current too: a rollback to the previous build must find a
 * token Daraz still accepts. (--drop-legacy removes the row once rolling back is off the table.)
 */
export function renewalTargets(source, hasLegacyRow) {
  if (source !== 'connection') return ['legacy']
  return hasLegacyRow ? ['connection', 'legacy'] : ['connection']
}

const legacyRowExists = async (db, shop) =>
  (await db.query('SELECT 1 FROM app_settings WHERE key = $1', [keyFor(shop)])).rows.length > 0

// Saves a connection's renewed tokens everywhere renewalTargets says. A shop disconnected while
// the renewal was under way stores nothing: its tokens were deleted on purpose.
async function saveRenewed(db, connection, renewed) {
  if (!(await renewTokens(db, connection.shopId, renewed))) {
    console.warn(`${connection.slug} was disconnected while its token was being renewed: the renewed token is not kept`)
    return
  }
  if (renewalTargets('connection', await legacyRowExists(db, connection.slug)).includes('legacy')) await saveLegacy(db, connection.slug, renewed)
}

async function saveLegacy(db, shop, tokens) {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [keyFor(shop), JSON.stringify(tokens)])
}

const ENV_PREFIX = { trendwave: 'DARAZ', balapasa: 'DARAZ_SHOP2' }

export function tokensFromEnv(shop) {
  const prefix = ENV_PREFIX[shop]
  const env = name => process.env[`${prefix}_${name}`]
  if (!prefix || !env('ACCESS_TOKEN') || !env('REFRESH_TOKEN')) return null
  return {
    accessToken: env('ACCESS_TOKEN'),
    refreshToken: env('REFRESH_TOKEN'),
    expiresAt: Number(env('TOKEN_EXPIRES_AT')) * 1000 || 0,
    refreshExpiresAt: Number(env('REFRESH_EXPIRES_AT')) * 1000 || 0,
  }
}

/** The shop's connection, or null where the vendor tables do not exist yet (code deployed before the schema). */
async function connectionOrNull(db, where) {
  try {
    return await loadConnection(db, where)
  } catch (err) {
    if (err.code === '42P01') return null // undefined_table
    throw err
  }
}

// Shared by both entry points: use the token, or renew it and keep the renewed one via `save`.
async function usable(tokens, now, { label, save, onReauthorize }) {
  const canRenew = process.env.DARAZ_TOKEN_RENEW === '1'
  const action = process.env.DARAZ_TOKEN_FORCE_RENEW === '1' && canRenew ? 'renew' : chooseToken(tokens, now, canRenew)

  if (action === 'use') return tokens.accessToken
  if (action === 'expired') throw new Error(`Daraz access token for "${label}" has expired and this machine may not renew it (DARAZ_TOKEN_RENEW is not 1)`)
  if (action === 'reauthorize') {
    await onReauthorize?.()
    throw new Error(`Daraz refresh token for "${label}" has expired: the seller must authorize the app again`)
  }

  try {
    const renewed = parseTokenResponse(await darazPost('/auth/token/refresh', { refresh_token: tokens.refreshToken }), now)
    await save(renewed)
    console.log(`token renewed for ${label}, valid until ${new Date(renewed.expiresAt).toISOString().slice(0, 10)}`)
    return renewed.accessToken
  } catch (err) {
    if (tokens.expiresAt > now) {
      console.error(`token renewal failed (${err.message}); continuing with the current token, valid until ${new Date(tokens.expiresAt).toISOString().slice(0, 10)}`)
      return tokens.accessToken
    }
    throw new Error(`Daraz token renewal failed and the current token has expired: ${err.message}`)
  }
}

/**
 * Access token for a shop, by slug. Call outside any transaction: a renewed token must be kept
 * even if the sync later rolls back.
 */
export async function getAccessToken(db, shop = 'trendwave', now = Date.now()) {
  const connection = await connectionOrNull(db, { slug: shop })
  const legacyRow = connection?.tokens ? null : (await db.query('SELECT value FROM app_settings WHERE key = $1', [keyFor(shop)])).rows[0] ?? null
  const env = connection?.tokens || legacyRow ? null : tokensFromEnv(shop)
  const source = pickSource({ connection, legacyRow, env })
  if (!source) throw new Error(`No Daraz tokens for "${shop}": the shop is not connected, and nothing is in app_settings or the environment`)

  if (source === 'connection') {
    return usable(connection.tokens, now, {
      label: shop,
      save: renewed => saveRenewed(db, connection, renewed),
      onReauthorize: () => reauthNeeded(db, connection.shopId),
    })
  }
  const tokens = source === 'legacy' ? JSON.parse(legacyRow.value) : env
  if (source === 'env') await saveLegacy(db, shop, tokens)
  return usable(tokens, now, { label: shop, save: renewed => saveLegacy(db, shop, renewed) })
}

/** Access token for a connected shop, by shop id. There is no fallback: a vendor's shop only ever has a connection. */
export async function getAccessTokenForShop(db, shopId, now = Date.now()) {
  const connection = await loadConnection(db, { shopId })
  if (!connection?.tokens) throw new Error('This shop is not connected to Daraz')
  return usable(connection.tokens, now, {
    label: connection.slug,
    save: renewed => saveRenewed(db, connection, renewed),
    onReauthorize: () => reauthNeeded(db, shopId),
  })
}
