// A shop's link to its Daraz seller account: daraz_connections, read and written with raw pg by
// the jobs. Tokens are sealed (secretbox.mjs) on the way in and opened on the way out; nothing
// here ever returns the sealed column to a caller that did not ask for the tokens themselves.
import { createId } from '@paralleldrive/cuid2'
import { seal, open } from './secretbox.mjs'

/** Whether the orders job should work on a shop. A banned shop, or a shop of a banned seller, is not worked on
 *  (a missing ban flag counts as not banned). */
export function syncable({ connectionStatus, shopStatus, vendorStatus, shopBanned = false, vendorBanned = false }) {
  return connectionStatus === 'CONNECTED' && shopStatus === 'ACTIVE' && vendorStatus === 'ACTIVE' && !shopBanned && !vendorBanned
}

// The admin blacklist: a shop that is banned, or whose seller is, is neither synced nor reported.
const NOT_BANNED = 'AND s.banned_at IS NULL AND v.banned_at IS NULL'

const SELECT = `
  SELECT c.id, c.shop_id, c.seller_id, c.status, c.tokens_enc, c.orders_cursor, c.orders_from,
         s.slug, s.name, s.status AS shop_status, v.status AS vendor_status, v.is_platform,
         s.banned_at IS NOT NULL AS shop_banned, v.banned_at IS NOT NULL AS vendor_banned
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
    LEFT JOIN daraz_connections c ON c.shop_id = s.id`

/**
 * The shop's connection, by shop id or slug, with its tokens opened. null when there is no such
 * shop or it has never been connected. Throws when the tokens cannot be opened: a wrong key must
 * be loud, and must never be mistaken for "no tokens".
 */
export async function loadConnection(db, { shopId, slug }) {
  const row = (await db.query(`${SELECT} WHERE ${shopId ? 's.id = $1' : 's.slug = $1'}`, [shopId ?? slug])).rows[0]
  if (!row || !row.id) return null
  return {
    id: row.id, shopId: row.shop_id, slug: row.slug, name: row.name, sellerId: row.seller_id, status: row.status,
    isPlatform: row.is_platform, shopBanned: Boolean(row.shop_banned), vendorBanned: Boolean(row.vendor_banned),
    tokens: row.tokens_enc ? JSON.parse(open(row.tokens_enc)) : null,
    ordersCursor: row.orders_cursor, ordersFrom: row.orders_from,
  }
}

const dateOrNull = ms => (ms ? new Date(ms) : null)

// A seller's connect passes `connect`; the operator's tools (migrate-platform.mjs) do not. With it:
// the seller id is written only where none is stored (it never changes once set; canBind refused a
// different one already), the account name is refreshed, connected_at is now, and the re-authorize
// email may be sent again for a later dead token. An orders floor only ever moves forward: a shop
// whose Daraz account was on another shop since it last connected gets a later floor (ordersFloor),
// and its cursor is cleared so its next run starts at that floor rather than at an old cursor that
// would fetch the orders the other shop already copied. A token renewal does not come through here
// (RENEW_TOKENS_SQL): an upsert would bring a disconnected shop back to life.
export const SAVE_TOKENS_SQL = `
  INSERT INTO daraz_connections (id, shop_id, tokens_enc, expires_at, refresh_expires_at, status, seller_id, account_name, connected_at, orders_from, updated_at)
  VALUES ($1, $2, $3, $4, $5, 'CONNECTED', $6, COALESCE($7, ''), CASE WHEN $8::boolean THEN now() ELSE NULL END, $9, now())
  ON CONFLICT (shop_id) DO UPDATE SET tokens_enc = EXCLUDED.tokens_enc, expires_at = EXCLUDED.expires_at,
    refresh_expires_at = EXCLUDED.refresh_expires_at, status = 'CONNECTED', updated_at = now(),
    seller_id = COALESCE(daraz_connections.seller_id, EXCLUDED.seller_id),
    account_name = CASE WHEN $8::boolean AND EXCLUDED.account_name <> '' THEN EXCLUDED.account_name ELSE daraz_connections.account_name END,
    connected_at = CASE WHEN $8::boolean THEN now() ELSE daraz_connections.connected_at END,
    reauth_emailed_at = CASE WHEN $8::boolean THEN NULL ELSE daraz_connections.reauth_emailed_at END,
    orders_from = GREATEST(daraz_connections.orders_from, EXCLUDED.orders_from),
    orders_cursor = CASE WHEN EXCLUDED.orders_from > COALESCE(daraz_connections.orders_from, '-infinity'::timestamp)
                         THEN NULL ELSE daraz_connections.orders_cursor END`

/**
 * The parameters of SAVE_TOKENS_SQL. Pure, so the renewal-versus-connect difference is tested.
 * @param {{ sellerId: string, accountName: string, ordersFrom: Date | null } | null} [connect]
 */
export function saveTokensParams(id, shopId, sealed, tokens, connect = null) {
  return [
    id, shopId, sealed, dateOrNull(tokens.expiresAt), dateOrNull(tokens.refreshExpiresAt),
    connect?.sellerId ?? null, connect ? (connect.accountName ?? '') : null, Boolean(connect), connect?.ordersFrom ?? null,
  ]
}

/**
 * Stores (sealed) tokens for a shop, creating its connection row if needed, and marks it connected.
 * `connect` ({ sellerId, accountName, ordersFrom }) only when a seller has just authorized the app.
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<unknown> }} db
 * @param {string} shopId
 * @param {{ accessToken: string, refreshToken: string, expiresAt: number, refreshExpiresAt: number }} tokens
 * @param {{ sellerId: string, accountName: string, ordersFrom: Date | null } | null} [connect]
 */
export async function saveTokens(db, shopId, tokens, connect = null) {
  await db.query(SAVE_TOKENS_SQL, saveTokensParams(createId(), shopId, seal(JSON.stringify(tokens)), tokens, connect))
}

// A renewed token for a shop that is still connected (or waiting to be re-authorized). Update-only
// and never on a DISCONNECTED row: a renewal that was already talking to Daraz when the seller
// pressed Disconnect must not store tokens the seller asked us to delete, or mark the shop
// connected again. Only a seller's connect (SAVE_TOKENS_SQL) moves a row out of DISCONNECTED.
export const RENEW_TOKENS_SQL = `
  UPDATE daraz_connections SET tokens_enc = $2, expires_at = $3, refresh_expires_at = $4, status = 'CONNECTED', updated_at = now()
   WHERE shop_id = $1 AND status <> 'DISCONNECTED'
  RETURNING shop_id`

export function renewTokensParams(shopId, sealed, tokens) {
  return [shopId, sealed, dateOrNull(tokens.expiresAt), dateOrNull(tokens.refreshExpiresAt)]
}

/** Stores a renewed token. false when the shop was disconnected meanwhile: nothing is stored. */
export async function renewTokens(db, shopId, tokens) {
  const r = await db.query(RENEW_TOKENS_SQL, renewTokensParams(shopId, seal(JSON.stringify(tokens)), tokens))
  return r.rows.length > 0
}

// ── What a seller's connect reads (daraz-connect.ts) ─────────────────────────
// $1 is the Daraz seller id, $2 the shop being connected ('' when the callback is about to create it).

/** A shop other than this one whose connection to the seller is live: it refuses the connect. */
export const LIVE_SHOP_FOR_SELLER_SQL = `
  SELECT shop_id FROM daraz_connections WHERE seller_id = $1 AND status <> 'DISCONNECTED' ORDER BY (shop_id = $2) ASC LIMIT 1`

/**
 * Was the seller's Daraz account connected to another shop since this shop last connected it (or
 * ever, for a shop never connected)? That shop copied the orders of its time, so this shop's
 * orders start from now (ordersFloor). A shop reconnecting an account nobody else held meanwhile
 * keeps its floor and cursor, and so picks up the orders placed while it was disconnected.
 */
export const HELD_ELSEWHERE_SQL = `
  SELECT 1 AS ok FROM daraz_connections o
   WHERE o.seller_id = $1 AND o.shop_id <> $2
     AND COALESCE(o.connected_at, o.updated_at) >
         COALESCE((SELECT m.connected_at FROM daraz_connections m WHERE m.shop_id = $2), '-infinity'::timestamp)
   LIMIT 1`

/**
 * The seller disconnected the shop: tokens gone, nothing synced. The seller id and connected_at
 * stay, so the shop can only be reconnected to the same Daraz account, and the account is free
 * for another shop (the unique index covers live connections only). Not on a banned shop.
 * $1 is the shop id; the caller has already checked the shop is theirs.
 */
export const DISCONNECT_SQL = `
  UPDATE daraz_connections SET status = 'DISCONNECTED', tokens_enc = NULL, expires_at = NULL, refresh_expires_at = NULL, updated_at = now()
   WHERE shop_id = $1 AND status <> 'DISCONNECTED'
     AND EXISTS (SELECT 1 FROM shops WHERE id = $1 AND banned_at IS NULL)`

/** The refresh token is dead: only the seller authorizing again can fix it. */
export async function markReauthNeeded(db, shopId) {
  await db.query(`UPDATE daraz_connections SET status = 'REAUTH_NEEDED', updated_at = now() WHERE shop_id = $1 AND status = 'CONNECTED'`, [shopId])
}

export async function saveOrdersCursor(db, shopId, date) {
  await db.query(`UPDATE daraz_connections SET orders_cursor = $2, last_sync_at = now(), updated_at = now() WHERE shop_id = $1`, [shopId, date])
}

/** Live shops whose connection needs the seller to authorize again. They are not synced, only reported. */
export const REAUTH_SHOPS_SQL = `
  SELECT s.id AS shop_id, s.slug, s.name, v.is_platform
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
    JOIN daraz_connections c ON c.shop_id = s.id
   WHERE c.status = 'REAUTH_NEEDED' AND s.status = 'ACTIVE' AND v.status = 'ACTIVE' ${NOT_BANNED}
   ORDER BY s.slug`

export async function listReauthShops(db) {
  const rows = (await db.query(REAUTH_SHOPS_SQL)).rows
  return rows.map(r => ({ shopId: r.shop_id, slug: r.slug, name: r.name, isPlatform: r.is_platform }))
}

/** Shops the orders job works on: connected, not paused or archived, vendor active, neither banned. */
export const SYNCABLE_SHOPS_SQL = `
  SELECT s.id AS shop_id, s.slug, s.name, v.is_platform
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
    JOIN daraz_connections c ON c.shop_id = s.id
   WHERE c.status = 'CONNECTED' AND s.status = 'ACTIVE' AND v.status = 'ACTIVE' ${NOT_BANNED}
   ORDER BY s.slug`

export async function listSyncableShops(db) {
  const rows = (await db.query(SYNCABLE_SHOPS_SQL)).rows
  return rows.map(r => ({ shopId: r.shop_id, slug: r.slug, name: r.name, isPlatform: r.is_platform }))
}

// ── The catalog job's shops ──────────────────────────────────────────────────
// The house shop is the platform vendor's shop with the slug 'trendwave' (HOUSE_SHOP_SLUG in catalog-rules.mjs).

/** Whether catalog-sync.mjs should copy a shop's Daraz catalog. The house shop is daily-sync.mjs's. */
export function catalogCopyable({ connectionStatus, shopStatus, vendorStatus, shopBanned, vendorBanned, catalogSync, isHouse }) {
  return syncable({ connectionStatus, shopStatus, vendorStatus, shopBanned, vendorBanned }) && Boolean(catalogSync) && !isHouse
}

/** Found by vendor and slug alone: a paused or never-connected TrendWave is still copied to the website. */
export const HOUSE_SHOP_SQL = `
  SELECT s.id AS shop_id, s.vendor_id, s.slug, s.name, s.catalog_backfilled_at
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
   WHERE s.slug = 'trendwave' AND v.is_platform`

export async function houseShop(db) {
  const r = (await db.query(HOUSE_SHOP_SQL)).rows[0]
  if (!r) return null
  return {
    shopId: r.shop_id, vendorId: r.vendor_id, slug: r.slug, name: r.name, isPlatform: true, isHouse: true,
    pricePercent: 0, catalogSync: true, backfilled: r.catalog_backfilled_at != null,
  }
}

/** What a house run works with on a database that has no house shop row: the DZ- products that have no shop. */
export const NO_HOUSE_SHOP = Object.freeze({ shopId: null, slug: 'trendwave', isHouse: true, pricePercent: 0, catalogSync: true, backfilled: false })

// price_rule and price_amount: the shop's rule beyond its percent (shop-rule.mjs).
const CATALOG_COLUMNS = `s.id AS shop_id, s.vendor_id, s.slug, s.name, s.price_percent, s.price_rule, s.price_amount, s.catalog_sync, v.is_platform`

/** The orders job's shops (connected, active, vendor active) with what the catalog job needs; never the house shop. */
export const CATALOG_SHOPS_SQL = `
  SELECT ${CATALOG_COLUMNS}, c.seller_id
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
    JOIN daraz_connections c ON c.shop_id = s.id
   WHERE c.status = 'CONNECTED' AND s.status = 'ACTIVE' AND v.status = 'ACTIVE' ${NOT_BANNED}
     AND NOT (s.slug = 'trendwave' AND v.is_platform)
   ORDER BY s.slug`

/** One shop by slug whether or not it is connected to Daraz: only a --fixture run uses it. */
export const CATALOG_SHOP_BY_SLUG_SQL = `
  SELECT ${CATALOG_COLUMNS}, NULL AS seller_id
    FROM shops s
    JOIN vendors v ON v.id = s.vendor_id
   WHERE s.slug = $1 AND s.status <> 'ARCHIVED' ${NOT_BANNED}
     AND NOT (s.slug = 'trendwave' AND v.is_platform)`

const catalogShop = r => ({
  shopId: r.shop_id, vendorId: r.vendor_id, slug: r.slug, name: r.name, isPlatform: r.is_platform, isHouse: false,
  sellerId: r.seller_id ?? null, pricePercent: Number(r.price_percent) || 0, catalogSync: r.catalog_sync,
  priceRule: r.price_rule ?? null, priceAmount: r.price_amount == null ? null : Number(r.price_amount),
})

export async function listCatalogShops(db) {
  return (await db.query(CATALOG_SHOPS_SQL)).rows.map(catalogShop)
}

export async function catalogShopBySlug(db, slug) {
  const r = (await db.query(CATALOG_SHOP_BY_SLUG_SQL, [slug])).rows[0]
  return r ? catalogShop(r) : null
}

/**
 * For a query over `products p LEFT JOIN shops s ON s.id = p.shop_id`: the product's shop is listed.
 * A product with no shop is the house shop's, and a house shop that has not been backfilled yet still
 * carries the column default (not listed) while its products are on sale, so it counts as listed.
 */
export const LISTED_SHOP_SQL = `(p.shop_id IS NULL OR s.listed OR (s.slug = 'trendwave' AND s.catalog_backfilled_at IS NULL
  AND EXISTS (SELECT 1 FROM vendors hv WHERE hv.id = s.vendor_id AND hv.is_platform)))`

/** The one-off tools from before shops existed act on every product: they stop when a second shop has any. */
export async function refuseOnOtherShops(db) {
  const other = (await db.query(
    `SELECT 1 FROM products p
      WHERE p.shop_id IS NOT NULL
        AND p.shop_id NOT IN (SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug = 'trendwave' AND v.is_platform)
      LIMIT 1`)).rows[0]
  if (!other) return
  console.error('refusing: this database has products of more than one shop')
  await db.end()
  process.exit(2)
}
