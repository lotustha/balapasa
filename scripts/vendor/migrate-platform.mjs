/**
 * Moves the platform's own two Daraz shops (TrendWave, Bala Pasa) onto the vendor tables: one
 * vendor flagged as the platform's, a shop each, their Daraz tokens sealed into a connection, and
 * every copied Daraz order pointed at its shop. Safe to run any number of times.
 *
 *   node scripts/vendor/migrate-platform.mjs [--dry-run]
 *   node scripts/vendor/migrate-platform.mjs --drop-legacy     after a day of clean runs
 *   node scripts/vendor/migrate-platform.mjs --reconnect <slug>  after re-authorizing a shop on Daraz
 *
 * The old app_settings rows (daraz.tokens.*, daraz.orders.cursor.*) are left alone so the previous
 * build keeps working; --drop-legacy removes them, and refuses until both shops have completed an
 * orders sync from their new connection.
 *
 * Needs DARAZ_TOKEN_KEY (32 random bytes, base64) in .env.local:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
import { useUtc } from '../daraz/utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { createId } from '@paralleldrive/cuid2'
import { darazGet } from '../daraz/api.mjs'
import { saveTokens } from '../daraz/connections.mjs'
import { seal } from '../daraz/secretbox.mjs'
import { tokensFromEnv } from '../daraz/tokens.mjs'
import { loadControls } from '../daraz/controls.mjs'
import { planMigration, dropLegacyAllowed, reconnectCheck, PLATFORM_SHOPS } from './migrate-platform-plan.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')
const DROP_LEGACY = process.argv.includes('--drop-legacy')
const RECONNECT = process.argv.includes('--reconnect') ? process.argv[process.argv.indexOf('--reconnect') + 1] ?? '' : null
const INDEX = 'daraz_connections_live_seller'
const tokenKey = slug => `daraz.tokens.${slug}`
const cursorKey = slug => `daraz.orders.cursor.${slug}`

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db) // now() must land in the columns as UTC, which is how the site reads them

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0] ?? null
const setting = async key => (await one('SELECT value FROM app_settings WHERE key = $1', [key]))?.value ?? null

async function readState() {
  const vendor = await one('SELECT id FROM vendors WHERE is_platform = true ORDER BY created_at LIMIT 1')
  const state = { vendor, shops: {}, legacy: {}, unassignedOrders: {}, controls: await loadControls(db), indexExists: false }
  for (const { slug } of PLATFORM_SHOPS) {
    const shop = await one(
      `SELECT s.id, (c.tokens_enc IS NOT NULL) AS has_tokens FROM shops s LEFT JOIN daraz_connections c ON c.shop_id = s.id WHERE s.slug = $1`, [slug])
    state.shops[slug] = shop ? { id: shop.id, hasTokens: Boolean(shop.has_tokens) } : null
    state.legacy[slug] = { tokens: Boolean(await setting(tokenKey(slug)) || tokensFromEnv(slug)), cursor: Boolean(await setting(cursorKey(slug))) }
    state.unassignedOrders[slug] = Number((await one('SELECT count(*) AS n FROM marketplace_orders WHERE shop = $1 AND shop_id IS NULL', [slug])).n)
  }
  state.indexExists = Boolean(await one('SELECT 1 AS ok FROM pg_indexes WHERE indexname = $1', [INDEX]))
  return state
}

// Who the Daraz account is, for the vendor panel and the one-account-one-shop rule. Best effort.
async function sellerOf(slug, accessToken) {
  try {
    const data = (await darazGet('/seller/get', {}, { accessToken })).data ?? {}
    return { sellerId: data.seller_id ? String(data.seller_id) : null, accountName: String(data.name ?? data.email ?? '') }
  } catch (err) {
    console.log(`  could not read the ${slug} seller profile from Daraz (${err.message.slice(0, 120)}); left empty`)
    // The second shop's account details were noted in the environment when it was first authorized.
    if (slug === 'balapasa') return { sellerId: process.env.DARAZ_SHOP2_SELLER_ID || null, accountName: process.env.DARAZ_SHOP2_ACCOUNT ?? '' }
    return { sellerId: null, accountName: '' }
  }
}

async function shopId(slug) {
  return (await one('SELECT id FROM shops WHERE slug = $1', [slug])).id
}

const run = {
  async 'create-vendor'() {
    const name = (await setting('STORE_NAME'))?.replace(/\|/g, '').trim() || 'Bala Pasa'
    await db.query(
      `INSERT INTO vendors (id, name, contact_name, phone, email, pan, status, is_platform, submitted_at, approved_at, created_at, updated_at)
       VALUES ($1, $2, '', $3, $4, '', 'ACTIVE', true, now(), now(), now(), now())`,
      [createId(), name, (await setting('STORE_PHONE')) ?? '', (await setting('STORE_EMAIL')) ?? ''])
    return `created the platform vendor "${name}"`
  },
  async 'create-shop'({ slug, name, status }) {
    const vendor = await one('SELECT id FROM vendors WHERE is_platform = true ORDER BY created_at LIMIT 1')
    await db.query(
      `INSERT INTO shops (id, vendor_id, name, slug, status, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, now(), now())`,
      [createId(), vendor.id, name, slug, status])
    return `created shop ${slug}${status === 'PAUSED' ? ' (paused: its orders were switched off in Settings)' : ''}`
  },
  async connect({ slug }) {
    const stored = await setting(tokenKey(slug))
    const tokens = stored ? JSON.parse(stored) : tokensFromEnv(slug)
    const id = await shopId(slug)
    const cursor = await setting(cursorKey(slug))
    const seller = await sellerOf(slug, tokens.accessToken)
    await saveTokens(db, id, tokens)
    await db.query(
      `UPDATE daraz_connections SET seller_id = COALESCE(seller_id, $2), account_name = CASE WHEN account_name = '' THEN $3 ELSE account_name END,
              orders_cursor = COALESCE(orders_cursor, $4), connected_at = COALESCE(connected_at, now())
        WHERE shop_id = $1`,
      [id, seller.sellerId, seller.accountName, cursor ? new Date(cursor) : null])
    return `connected ${slug}: tokens sealed${cursor ? ', orders cursor carried over' : ''}${seller.sellerId ? `, seller ${seller.sellerId}` : ''}`
  },
  async 'backfill-orders'({ slug }) {
    const r = await db.query('UPDATE marketplace_orders SET shop_id = $1 WHERE shop = $2 AND shop_id IS NULL', [await shopId(slug), slug])
    return `pointed ${r.rowCount} ${slug} order${r.rowCount === 1 ? '' : 's'} at the shop`
  },
  async 'create-index'() {
    // One live connection per Daraz account. Prisma cannot express a partial index, so it lives here.
    await db.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${INDEX} ON daraz_connections (seller_id) WHERE status <> 'DISCONNECTED' AND seller_id IS NOT NULL`)
    return 'created the one-shop-per-Daraz-account index'
  },
}

const describe = a => (a.slug ? `${a.type} ${a.slug}` : a.type)

async function migrate() {
  const actions = planMigration(await readState())
  if (!actions.length) return console.log('nothing to do: the platform vendor, both shops and their connections are in place')
  if (actions.some(a => a.type === 'connect')) seal('check') // fail before changing anything if DARAZ_TOKEN_KEY is unusable
  if (DRY_RUN) return console.log(`dry run, would: ${actions.map(describe).join('; ')}`)
  for (const action of actions) console.log(`- ${await run[action.type](action)}`)
  const left = planMigration(await readState())
  console.log(left.length ? `STILL TO DO: ${left.map(describe).join('; ')}` : 'done')
  if (left.length) process.exitCode = 1
}

async function dropLegacy() {
  const connections = {}
  for (const { slug } of PLATFORM_SHOPS) {
    const c = await one(
      `SELECT c.status, c.connected_at, c.last_sync_at FROM daraz_connections c JOIN shops s ON s.id = c.shop_id WHERE s.slug = $1`, [slug])
    connections[slug] = c ? { status: c.status, connectedAt: c.connected_at, lastSyncAt: c.last_sync_at } : null
  }
  if (!dropLegacyAllowed(connections)) {
    console.error('refusing: both shops must be CONNECTED and have completed an orders sync since they were connected')
    process.exitCode = 1
    return
  }
  const keys = PLATFORM_SHOPS.flatMap(({ slug }) => [tokenKey(slug), cursorKey(slug)])
  if (DRY_RUN) return console.log(`dry run, would delete app_settings: ${keys.join(', ')}`)
  const r = await db.query('DELETE FROM app_settings WHERE key = ANY($1::text[])', [keys])
  console.log(`deleted ${r.rowCount} legacy settings row${r.rowCount === 1 ? '' : 's'}`)
}

/**
 * One of the platform's shops lost its Daraz authorization (the refresh token expired). After
 * authorizing again on Daraz and putting the new tokens in .env.local, this seals them into the
 * shop's connection and marks it connected, so the orders job picks it up on its next run.
 */
async function reconnect(slug) {
  const known = PLATFORM_SHOPS.some(s => s.slug === slug)
  const shop = known ? await one('SELECT id FROM shops WHERE slug = $1', [slug]) : null
  const tokens = known ? tokensFromEnv(slug) : null
  const verdict = reconnectCheck({ shopExists: Boolean(shop), envTokens: Boolean(tokens) })
  if (!verdict.ok) {
    console.error(`cannot reconnect "${slug}": ${verdict.error}`)
    process.exitCode = 1
    return
  }
  if (DRY_RUN) return console.log(`dry run, would seal the tokens from the environment into ${slug} and mark it connected`)
  await saveTokens(db, shop.id, tokens)
  // Keep the old settings row in step while it exists, as a renewal would.
  await db.query('UPDATE app_settings SET value = $2, updated_at = now() WHERE key = $1', [tokenKey(slug), JSON.stringify(tokens)])
  console.log(`reconnected ${slug}: new tokens sealed, connection marked connected`)
}

try {
  await (RECONNECT !== null ? reconnect(RECONNECT) : DROP_LEGACY ? dropLegacy() : migrate())
} catch (err) {
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
