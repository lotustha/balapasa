// The token writes and the connect reads of connections.mjs, run against a real Postgres (PGlite,
// in memory) instead of read as text. What is checked is the rows each statement leaves behind:
// a connect, a reconnect, a renewal, a disconnect, a renewal that lands after a disconnect, an
// orders floor across a Daraz account moving between shops, and the one-live-shop-per-account index.
//
// PGlite comes with the Prisma tooling and is not a dependency of its own: where it is missing the
// tests are skipped, never pointed at DATABASE_URL.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SAVE_TOKENS_SQL, saveTokensParams, RENEW_TOKENS_SQL, renewTokensParams, DISCONNECT_SQL,
  LIVE_SHOP_FOR_SELLER_SQL, HELD_ELSEWHERE_SQL,
} from './connections.mjs'
import { canBind, ordersFloor } from '../../src/lib/vendor/connect-rules.ts'

let PGlite = null
try {
  ({ PGlite } = await import('@electric-sql/pglite'))
} catch {
  // skipped below
}
const skip = PGlite ? false : 'PGlite is not installed'

// The columns these statements touch, typed as Prisma creates them (DateTime is timestamp(3)), and
// the partial index from scripts/vendor/migrate-platform.mjs.
const SCHEMA = `
  CREATE TYPE "DarazConnectionStatus" AS ENUM ('CONNECTED', 'REAUTH_NEEDED', 'DISCONNECTED');
  CREATE TABLE vendors (id text PRIMARY KEY, banned_at timestamp(3));
  CREATE TABLE shops (id text PRIMARY KEY, vendor_id text NOT NULL REFERENCES vendors(id), banned_at timestamp(3));
  CREATE TABLE daraz_connections (
    id text PRIMARY KEY,
    shop_id text NOT NULL UNIQUE REFERENCES shops(id) ON DELETE CASCADE,
    seller_id text,
    account_name text NOT NULL DEFAULT '',
    tokens_enc text,
    expires_at timestamp(3),
    refresh_expires_at timestamp(3),
    status "DarazConnectionStatus" NOT NULL DEFAULT 'DISCONNECTED',
    orders_cursor timestamp(3),
    orders_from timestamp(3),
    last_sync_at timestamp(3),
    reauth_emailed_at timestamp(3),
    connected_at timestamp(3),
    updated_at timestamp(3) NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX daraz_connections_live_seller ON daraz_connections (seller_id) WHERE status <> 'DISCONNECTED' AND seller_id IS NOT NULL;
  INSERT INTO vendors (id) VALUES ('v1'), ('v2');
  INSERT INTO shops (id, vendor_id) VALUES ('A', 'v1'), ('B', 'v2'), ('C', 'v2');`

// Prisma keeps UTC in timestamp-without-time-zone columns; read them back the same way whatever
// the machine's time zone.
const TIMESTAMP_OID = 1114
// One database for the file (starting one takes seconds), emptied before each test and closed
// at the end so the run can exit.
let shared = null
async function freshDb() {
  if (!shared) {
    shared = new PGlite({ parsers: { [TIMESTAMP_OID]: v => new Date(`${v.replace(' ', 'T')}Z`) } })
    await shared.exec(SCHEMA)
  }
  await shared.exec('DELETE FROM daraz_connections; UPDATE shops SET banned_at = NULL;')
  return shared
}
test.after(async () => { await shared?.close() })

const toks = n => ({ accessToken: `a${n}`, refreshToken: `r${n}`, expiresAt: Date.UTC(2027, 0, n), refreshExpiresAt: Date.UTC(2027, 5, n) })
const T = day => new Date(Date.UTC(2026, 10, day))
const row = async (db, shopId) => (await db.query('SELECT * FROM daraz_connections WHERE shop_id = $1', [shopId])).rows[0]
let ids = 0

/**
 * finishConnect's database part, in its order: the live-shop refusal, the held-elsewhere floor,
 * the save. `now` stands for the clock; connected_at is pinned to it so the sequence is exact.
 */
async function connect(db, shopId, sellerId, now, { accountName = 'Ram Gadgets', tokens = toks(1) } = {}) {
  const shopSellerId = (await row(db, shopId))?.seller_id ?? null
  const live = (await db.query(LIVE_SHOP_FOR_SELLER_SQL, [sellerId, shopId])).rows
  const bind = canBind({ shopSellerId, incomingSellerId: sellerId, liveShopIdForSeller: live[0]?.shop_id ?? null, shopId })
  if (!bind.ok) return bind.code
  const seen = (await db.query(HELD_ELSEWHERE_SQL, [sellerId, shopId])).rows.length > 0
  await db.query(SAVE_TOKENS_SQL, saveTokensParams(`c${++ids}`, shopId, `sealed-${tokens.accessToken}`, tokens, { sellerId, accountName, ordersFrom: ordersFloor(seen, now) }))
  await db.query('UPDATE daraz_connections SET connected_at = $2 WHERE shop_id = $1', [shopId, now])
  return 'ok'
}
const disconnect = (db, shopId) => db.query(DISCONNECT_SQL, [shopId])
const synced = (db, shopId, cursor) => db.query('UPDATE daraz_connections SET orders_cursor = $2, last_sync_at = $2 WHERE shop_id = $1', [shopId, cursor])
const renew = async (db, shopId, n) => (await db.query(RENEW_TOKENS_SQL, renewTokensParams(shopId, `sealed-a${n}`, toks(n)))).rows.length > 0

test('a first connect creates the row: connected, who the account is, no floor for an account new to us', { skip }, async () => {
  const db = await freshDb()
  assert.equal(await connect(db, 'A', 'X', T(1)), 'ok')
  const r = await row(db, 'A')
  assert.equal(r.status, 'CONNECTED')
  assert.equal(r.seller_id, 'X')
  assert.equal(r.account_name, 'Ram Gadgets')
  assert.equal(r.tokens_enc, 'sealed-a1')
  assert.deepEqual(r.expires_at, new Date(toks(1).expiresAt))
  assert.equal(r.orders_from, null)
  assert.equal(r.reauth_emailed_at, null)
})

test('a reconnect refreshes the tokens, keeps a stored name when Daraz gives none, and allows the re-authorize email again', { skip }, async () => {
  const db = await freshDb()
  await connect(db, 'A', 'X', T(1))
  await db.query(`UPDATE daraz_connections SET status = 'REAUTH_NEEDED', reauth_emailed_at = now() WHERE shop_id = 'A'`)
  assert.equal(await connect(db, 'A', 'X', T(2), { accountName: '', tokens: toks(2) }), 'ok')
  const r = await row(db, 'A')
  assert.equal(r.status, 'CONNECTED')
  assert.equal(r.account_name, 'Ram Gadgets')
  assert.equal(r.tokens_enc, 'sealed-a2')
  assert.equal(r.reauth_emailed_at, null)
})

test('an operator save (no connect) leaves who the account is and connected_at alone', { skip }, async () => {
  const db = await freshDb()
  await connect(db, 'A', 'X', T(1))
  await db.query(SAVE_TOKENS_SQL, saveTokensParams('c-op', 'A', 'sealed-op', toks(3)))
  const r = await row(db, 'A')
  assert.equal(r.seller_id, 'X')
  assert.equal(r.account_name, 'Ram Gadgets')
  assert.deepEqual(r.connected_at, T(1))
  assert.equal(r.tokens_enc, 'sealed-op')
})

test('a renewal updates a connected shop, and stores nothing on a shop disconnected meanwhile', { skip }, async () => {
  const db = await freshDb()
  await connect(db, 'A', 'X', T(1))
  assert.equal(await renew(db, 'A', 2), true)
  assert.equal((await row(db, 'A')).tokens_enc, 'sealed-a2')

  await disconnect(db, 'A')
  assert.equal(await renew(db, 'A', 3), false)
  const r = await row(db, 'A')
  assert.equal(r.status, 'DISCONNECTED')
  assert.equal(r.tokens_enc, null)
  assert.equal(r.expires_at, null)
})

test('a renewal never creates a row for a shop that was never connected', { skip }, async () => {
  const db = await freshDb()
  assert.equal(await renew(db, 'A', 1), false)
  assert.equal(await row(db, 'A'), undefined)
})

test('disconnecting clears the tokens, keeps the seller id, and leaves a banned shop alone', { skip }, async () => {
  const db = await freshDb()
  await connect(db, 'A', 'X', T(1))
  await connect(db, 'B', 'Y', T(1))
  await disconnect(db, 'A')
  const a = await row(db, 'A')
  assert.equal(a.status, 'DISCONNECTED')
  assert.equal(a.tokens_enc, null)
  assert.equal(a.seller_id, 'X')

  await db.query(`UPDATE shops SET banned_at = now() WHERE id = 'B'`)
  await disconnect(db, 'B')
  assert.equal((await row(db, 'B')).status, 'CONNECTED')
})

test('an account live on one shop is refused for another, and the index refuses a racing save', { skip }, async () => {
  const db = await freshDb()
  await connect(db, 'A', 'X', T(1))
  assert.equal(await connect(db, 'B', 'X', T(2)), 'taken')
  assert.equal(await row(db, 'B'), undefined, 'a refused connect stored a row')

  // Two callbacks racing past the read: the second save hits the one-live-shop index.
  await assert.rejects(
    db.query(SAVE_TOKENS_SQL, saveTokensParams('c-race', 'B', 'sealed', toks(1), { sellerId: 'X', accountName: '', ordersFrom: null })),
    e => e.code === '23505')

  // A shop stays on its own account.
  await connect(db, 'C', 'Z', T(1))
  await disconnect(db, 'C')
  assert.equal(await connect(db, 'C', 'X2', T(3)), 'other_account')
})

test('A then B then A then B: each shop starts after the orders the other copied, and a plain reconnect keeps its place', { skip }, async () => {
  const db = await freshDb()
  // A holds X first: no floor.
  await connect(db, 'A', 'X', T(1))
  await synced(db, 'A', T(2))
  await disconnect(db, 'A')

  // B takes X: A copied the orders before, so B starts now.
  await connect(db, 'B', 'X', T(3))
  assert.deepEqual((await row(db, 'B')).orders_from, T(3))
  await synced(db, 'B', T(4))
  await disconnect(db, 'B')

  // A takes X back: B held it since A's last connect, so A's floor moves up and its old cursor goes.
  await connect(db, 'A', 'X', T(5))
  let a = await row(db, 'A')
  assert.deepEqual(a.orders_from, T(5))
  assert.equal(a.orders_cursor, null)
  await synced(db, 'A', T(6))
  await disconnect(db, 'A')

  // B takes X back: its floor moves from T3 to now, past everything A copied in T5..T6.
  await connect(db, 'B', 'X', T(7))
  let b = await row(db, 'B')
  assert.deepEqual(b.orders_from, T(7))
  assert.equal(b.orders_cursor, null)
  await synced(db, 'B', T(8))
  await disconnect(db, 'B')

  // B again, with nobody else on X meanwhile: floor and cursor stay, so the orders placed while it
  // was disconnected are still picked up.
  await connect(db, 'B', 'X', T(9))
  b = await row(db, 'B')
  assert.deepEqual(b.orders_from, T(7))
  assert.deepEqual(b.orders_cursor, T(8))

  // A renewal never moves a floor.
  await renew(db, 'B', 4)
  assert.deepEqual((await row(db, 'B')).orders_from, T(7))
  a = await row(db, 'A')
  assert.equal(a.status, 'DISCONNECTED')
})
