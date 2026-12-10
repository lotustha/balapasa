/**
 * Proves, over HTTP against a running dev server, that one vendor's login cannot reach another
 * vendor's data, that each role is held to its abilities, and that suspending a vendor or removing
 * a member takes effect on the very next request. The same for printing: labels, invoices, pick
 * lists, the printed marks and the "Not printed" list.
 *
 * And for catalogs: a seller's products are read only by that seller's people, the price rule, one
 * product's own price and the admin's shop settings are held to who may write them, staff tools leave sellers' products
 * alone, and nothing of a seller's is visible while "Vendor listings" is off, or can be ordered at
 * all. With the switch on: unlisting, suspending, the daily limit and a stale catalog each take
 * effect on the next request.
 *
 * And for the marketplace face: follows are each customer's own and exist only while the switch is
 * on, store pages and the shops directory are not found while it is off, the preview opens for a
 * platform admin and nobody else, a shop at its limit leaves the ranked lists while its own page,
 * its followers and saved products keep it, a search lifts a followed shop but never past stock
 * or a better match, and no public answer names a tier or carries anything private of a shop.
 *
 * And for the blacklist: a vendor asks for a review of its own blocks only, five times a day, the
 * blacklist is the ADMIN's alone, and a block's private note reaches nobody else.
 *
 *   npm run dev                                  (in another terminal)
 *   node scripts/vendor/isolation-check.mjs [--base http://localhost:3000] [--keep]
 *
 * It seeds two throwaway vendors (ISO Alpha, ISO Beta) with *.invalid email addresses, which the
 * app never sends mail to, and removes them at the end (--keep leaves them for inspection).
 * It refuses to run anywhere but a developer machine with a local database (local-only.mjs).
 *
 * For the catalog checks it also changes three things that are not its own rows, and puts each
 * back when it ends, however it ends: the "Vendor listings" switch, a few columns of the house
 * shop (listed, tier, daily limit, the backfill and copy times), and the settings that would let
 * a test order send a message (they are set aside while orders are placed). What they were is
 * kept in the database while the check runs, so a run that was killed is put right by the next.
 * The test orders are a guest's, with no email address, for products the check made itself.
 * At the very end it works the stored ranking scores out once more, as the hourly job does: the
 * admin routes it calls refresh them while its own products are in the store.
 *
 * Against "next dev" a route that has to be compiled again can answer one request with 500
 * ("Unexpected end of JSON input" in the server's log). A read answered with 500 is therefore
 * asked once more, and the run prints each address it had to ask twice; a write is never sent
 * twice. A production build ("npm run build", "npm run start") does not do this at all.
 *
 * It never reaches Daraz. ISO Alpha's shops have no Daraz connection and ISO Beta's holds a marker
 * that cannot be opened, so every label or invoice request here ends before a Daraz call; no
 * check sends "ask", and no label or invoice is ever requested for a shop the check did not seed.
 * The Daraz connect callbacks (isolation-daraz.mjs) are each refused before the code exchange.
 */
import { createHash, randomBytes } from 'node:crypto'
import { readFile, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from 'dotenv'
import sharp from 'sharp'
import pg from 'pg'
import { SignJWT } from 'jose'
import { createId } from '@paralleldrive/cuid2'
import { useUtc } from '../daraz/utc.mjs'
import { refreshRanks } from '../catalog/rank-refresh-lib.mjs'
import { assertLocalOnly, databaseUrl } from './local-only.mjs'
import {
  UPLOAD_SENTENCES, addedFiles, asksAgain, filesOf, inStockBelow, lookFieldIn, pairFault,
  shapeFault, shopPrivateIn, storedFault, tierNameIn,
} from './isolation-rules.mjs'
import { park, quietRefusal, restore } from './quiet.mjs'
import { BUYER, sellingChecks } from './isolation-selling.mjs'
import { darazConnectChecks } from './isolation-daraz.mjs'

config({ path: '.env.local', quiet: true })

const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const BASE = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
const KEEP = process.argv.includes('--keep')

assertLocalOnly('the isolation check')
const url = databaseUrl()
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('refusing: --base must be a local server'); process.exit(2) }

const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0] ?? null

// ── Results ─────────────────────────────────────────────────────────────────
const failures = []
const notes = [] // what a run could not check here, and why
let passed = 0
const bodies = [] // every response body with who asked, for the leak scans
function check(name, ok, detail = '') {
  if (ok) passed++
  else failures.push(`${name}${detail ? `: ${detail}` : ''}`)
}
const refused = r => r.status === 403 || r.status === 404

// ── Callers ─────────────────────────────────────────────────────────────────
const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? 'development-only-secret-not-for-production')
const tokens = new Map()
async function tokenFor(profile) {
  if (!tokens.has(profile.id)) {
    tokens.set(profile.id, await new SignJWT({ sub: profile.id, email: profile.email, role: profile.role, name: profile.name ?? undefined })
      .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').setIssuedAt().sign(secret))
  }
  return tokens.get(profile.id)
}
const askedTwice = [] // reads the server answered with 500 once: printed at the end
/** One request. A read answered with 500 is asked once more (asksAgain says why); both answers are kept for the leak scans. */
async function ask(profile, method, path, headers, body) {
  for (let tries = 1; ; tries++) {
    const res = await fetch(`${BASE}${path}`, { method, headers, body, redirect: 'manual' })
    const text = await res.text()
    bodies.push({ path: `${method} ${path}`, url: path, text, who: profile?.id ?? null })
    if (!asksAgain({ method, status: res.status, tries })) return { res, text }
    askedTwice.push(path)
  }
}
async function send(profile, method, path, headers, body) {
  if (profile) headers.Authorization = `Bearer ${await tokenFor(profile)}`
  const { res, text } = await ask(profile, method, path, headers, body)
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers }
}
async function call(profile, method, path, body, extraHeaders = {}) {
  const headers = { ...extraHeaders }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return send(profile, method, path, headers, body === undefined ? undefined : JSON.stringify(body))
}
/** A page as a browser asks for it: signed in by the session cookie, with no Authorization header. */
async function browse(profile, path) {
  const headers = profile ? { Cookie: `auth-token=${await tokenFor(profile)}` } : {}
  const { res, text } = await ask(profile, 'GET', path, headers)
  return { status: res.status, json: null, text, headers: res.headers }
}
/** A POST as the panel's hidden form sends it. */
async function callForm(profile, path, fields, extraHeaders = {}) {
  const headers = { ...extraHeaders, 'Content-Type': 'application/x-www-form-urlencoded' }
  return send(profile, 'POST', path, headers, new URLSearchParams(fields).toString())
}

// ── Printing ────────────────────────────────────────────────────────────────
const PRINT = '/api/vendor/orders/print', MARKS = '/api/vendor/orders/print-marks', TICKED = '/api/vendor/orders/ticked'
const KINDS = ['label', 'invoice', 'pick-list']
const header = (r, name) => r.headers.get(name) ?? ''
/** An HTML page under the print headers, as every answer of the print route must be. */
const isPage = r => header(r, 'content-type').startsWith('text/html') && header(r, 'content-security-policy').startsWith('sandbox')
const print = (profile, kind, ids, more = {}) => call(profile, 'POST', PRINT, { kind, ids, ...more })
const mark = (profile, orderIds, kind, printed) => call(profile, 'POST', MARKS, { orderIds, kind, printed })
const marks = orderId => one('SELECT label_printed_at, invoice_printed_at, pick_list_printed_at FROM marketplace_orders WHERE id = $1', [orderId])
const itemMarks = async orderId => (await q('SELECT label_printed_at FROM marketplace_order_items WHERE order_id = $1 ORDER BY external_item_id', [orderId])).map(i => i.label_printed_at)
const unmarked = m => m !== null && m.label_printed_at === null && m.invoice_printed_at === null && m.pick_list_printed_at === null
async function clearMarks(shopId) {
  await db.query('UPDATE marketplace_orders SET label_printed_at = NULL, invoice_printed_at = NULL, pick_list_printed_at = NULL WHERE shop_id = $1', [shopId])
  await db.query('UPDATE marketplace_order_items SET label_printed_at = NULL WHERE order_id IN (SELECT id FROM marketplace_orders WHERE shop_id = $1)', [shopId])
}
/** The Daraz order numbers on the "Not printed" list (or any orders list), sorted. */
const numbers = r => (r.json?.orders ?? []).map(o => o.externalId).sort().join(' ')

// ── Seed ────────────────────────────────────────────────────────────────────
const TAG = 'isocheck'
const mail = name => `${TAG}-${name}@example.invalid`

const GUEST = `ISO Guest ${TAG}` // the name on every test order
const SUPPLIER = `ISO Supplier ${TAG}`
const ISO_SKU = '99300' // the check's own range of invented Daraz ids: 99300xxxxx
const UPLOADS = join(process.cwd(), 'uploads', 'images') // where the upload route writes a shop's pictures

async function cleanup() {
  const vendors = (await q(`SELECT id FROM vendors WHERE name LIKE 'ISO %' AND email LIKE '${TAG}-%'`)).map(v => v.id)
  const shops = (await q('SELECT id FROM shops WHERE vendor_id = ANY($1::text[])', [vendors])).map(s => s.id)
  const people = (await q(`SELECT id::text AS id FROM profiles WHERE email LIKE '${TAG}-%'`)).map(p => p.id)
  // Test orders first: their day rows, logs, lines, parcels and vendor rows, then the orders. The
  // selling sections' orders are found by shop, by checkout (the house half of a mixed cart), by
  // buyer name and by the isocheck customers who placed them.
  const orders = (await q(
    `SELECT id FROM orders WHERE name = ANY($1::text[]) OR name LIKE 'ISO Buyer %' OR shop_id = ANY($2::text[])
        OR checkout_id IN (SELECT checkout_id FROM orders WHERE shop_id = ANY($2::text[]) AND checkout_id IS NOT NULL)
        OR user_id = ANY($3::text[]) OR email LIKE '${TAG}-%'`, [[GUEST, BUYER.name], shops, people])).map(o => o.id)
  await db.query(`DELETE FROM shop_day_orders WHERE order_id = ANY($1::text[]) OR order_id LIKE '${TAG}-%' OR shop_id = ANY($2::text[])`, [orders, shops])
  await db.query('DELETE FROM notification_logs WHERE order_id = ANY($1::text[])', [orders])
  await db.query('DELETE FROM order_status_logs WHERE order_id = ANY($1::text[])', [orders])
  await db.query('DELETE FROM inventory_logs WHERE reference_id = ANY($1::text[])', [orders])
  await db.query('DELETE FROM order_items WHERE order_id = ANY($1::text[])', [orders])
  await db.query('DELETE FROM shipments WHERE order_id = ANY($1::text[]) OR shop_id = ANY($2::text[])', [orders, shops])
  await db.query('DELETE FROM vendor_orders WHERE order_id = ANY($1::text[]) OR shop_id = ANY($2::text[])', [orders, shops])
  await db.query('DELETE FROM orders WHERE id = ANY($1::text[])', [orders])
  // The ISO vendors' money: ledger entries (append-only: deleted only inside a transaction that
  // says it is a cleanup), top-ups and their slips, withdrawals, rate history, accounts.
  await db.query('BEGIN')
  try {
    await db.query("SET LOCAL balapasa.ledger_cleanup = 'on'")
    await db.query('DELETE FROM vendor_credit_entries WHERE vendor_id = ANY($1::text[])', [vendors])
    await db.query('COMMIT')
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  }
  const slips = (await q('SELECT proof_file FROM vendor_top_ups WHERE vendor_id = ANY($1::text[]) AND proof_file IS NOT NULL', [vendors])).map(r => r.proof_file)
  for (const name of slips) await unlink(join(process.cwd(), 'private-uploads', 'vendor-topups', name)).catch(() => {})
  await db.query('DELETE FROM vendor_top_ups WHERE vendor_id = ANY($1::text[])', [vendors])
  await db.query('DELETE FROM vendor_withdrawals WHERE vendor_id = ANY($1::text[])', [vendors])
  await db.query(`DELETE FROM commission_changes WHERE scope = 'VENDOR' AND scope_id = ANY($1::text[])`, [vendors])
  await db.query('DELETE FROM vendor_credit_accounts WHERE vendor_id = ANY($1::text[])', [vendors])
  await db.query('DELETE FROM addresses WHERE user_id = ANY($1::text[])', [people])
  await db.query(`DELETE FROM order_code_counters WHERE prefix LIKE '%ISO-${ISO_SKU}%'`)
  // Products before shops: a shop that still owns a product cannot be deleted.
  const products = (await q(`SELECT id FROM products WHERE shop_id = ANY($1::text[]) OR slug LIKE '${TAG}-%'`, [shops])).map(p => p.id)
  await db.query(`DELETE FROM product_blocks WHERE product_id = ANY($1::text[]) OR shop_id = ANY($2::text[]) OR note LIKE '%${TAG}'`, [products, shops])
  await db.query('DELETE FROM reviews WHERE product_id = ANY($1::text[])', [products])
  await db.query('DELETE FROM wishlist_items WHERE product_id = ANY($1::text[]) OR user_id = ANY($2::text[])', [products, people])
  await db.query('DELETE FROM inventory_logs WHERE product_id = ANY($1::text[])', [products])
  await db.query('DELETE FROM product_variants WHERE product_id = ANY($1::text[])', [products])
  await db.query('DELETE FROM product_options WHERE product_id = ANY($1::text[])', [products])
  await db.query('DELETE FROM price_history WHERE shop_id = ANY($1::text[]) OR product_id = ANY($2::text[])', [shops, products])
  await db.query('DELETE FROM products WHERE id = ANY($1::text[])', [products])
  await db.query('DELETE FROM suppliers WHERE name = $1', [SUPPLIER])
  // The shops' uploaded pictures (logo and cover) and their media records.
  const pictures = (await readdir(UPLOADS).catch(() => [])).filter(f => shops.some(id => f.startsWith(`shop-${id}-`)))
  const kept = (await Promise.all(pictures.map(f => unlink(join(UPLOADS, f)).then(() => null, err => `${f} (${err.code})`)))).filter(Boolean)
  if (kept.length) console.error(`could not delete the check's uploaded pictures: ${kept.join(', ')}`)
  await db.query('DELETE FROM media_assets WHERE url LIKE ANY($1::text[])', [shops.map(id => `/uploads/images/shop-${id}-%`)])
  await db.query('DELETE FROM shop_follows WHERE shop_id = ANY($1::text[]) OR user_id = ANY($2::text[])', [shops, people])
  await db.query('DELETE FROM marketplace_orders WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM sync_runs WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM vendors WHERE id = ANY($1::text[])', [vendors])
  await db.query(`DELETE FROM vendor_members WHERE profile_id IN (SELECT id FROM profiles WHERE email LIKE '${TAG}-%')`)
  await db.query(`DELETE FROM vendor_invites WHERE email LIKE '${TAG}-%'`)
  await db.query(`DELETE FROM profiles WHERE email LIKE '${TAG}-%'`)
}

// ── What the check changes that is not its own, and puts back ───────────────
const LIVE_KEY = 'VENDOR_LISTINGS_LIVE', TICK_KEY = 'VENDOR_TICK_AT', SAVED_KEY = `${TAG}-saved-state`
const HOUSE = `SELECT s.id, s.name, s.vendor_id, s.listed, s.tier::text AS tier, s.daily_order_limit,
                      s.catalog_backfilled_at::text AS backfilled, s.catalog_synced_at::text AS synced
                 FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug = 'trendwave' AND v.is_platform`
const setting = async key => (await one('SELECT value FROM app_settings WHERE key = $1', [key]))?.value ?? null
const putSetting = (key, value) => db.query(
  `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`, [key, value])
const setLive = on => putSetting(LIVE_KEY, on ? 'true' : 'false')

/** Writes down the switch, the tick's stamp (a step that needs checkout live calls the tick) and the house shop as they are. A note left by a killed run is kept: it holds the real state. */
async function saveState() {
  if (await setting(SAVED_KEY) !== null) return
  // Every VENDOR_ setting as it is (the two switches, the tick's stamp, the selling settings): the selling sections change them.
  const selling = Object.fromEntries((await q(`SELECT key, value FROM app_settings WHERE key LIKE 'VENDOR\\_%'`)).map(r => [r.key, r.value]))
  await putSetting(SAVED_KEY, JSON.stringify({ live: await setting(LIVE_KEY), tick: await setting(TICK_KEY), house: await one(HOUSE), selling }))
}
/** Puts back the switch, the house shop and the set-aside settings, then forgets the note. Safe to call twice. */
async function restoreState() {
  await restore(db)
  const note = await setting(SAVED_KEY)
  if (note === null) return
  const { live, tick, house, selling } = JSON.parse(note)
  if (live === null) await db.query('DELETE FROM app_settings WHERE key = $1', [LIVE_KEY])
  else await putSetting(LIVE_KEY, live)
  if (tick === null) await db.query('DELETE FROM app_settings WHERE key = $1', [TICK_KEY])
  else if (tick !== undefined) await putSetting(TICK_KEY, tick)
  // A note written before the selling sections existed has no `selling`: then only the two above are put back.
  if (selling) {
    await db.query(`DELETE FROM app_settings WHERE key LIKE 'VENDOR\\_%' AND NOT (key = ANY($1::text[]))`, [Object.keys(selling)])
    for (const [key, value] of Object.entries(selling)) await putSetting(key, value)
  }
  if (house) {
    await db.query(
      `UPDATE shops SET listed = $2, tier = $3::"ShopTier", daily_order_limit = $4, catalog_backfilled_at = $5::timestamp, catalog_synced_at = $6::timestamp
        WHERE id = $1`,
      [house.id, house.listed, house.tier, house.daily_order_limit, house.backfilled, house.synced])
  }
  await db.query('DELETE FROM app_settings WHERE key = $1', [SAVED_KEY])
}
/** Sets aside the settings that would let a test order send a message. Null when orders may be placed, or why not. */
async function quietOrders() {
  await park(db)
  return quietRefusal({ env: process.env, settingKeys: (await q('SELECT key FROM app_settings')).map(r => r.key) })
}

// Ctrl-C, a kill, a crash: the same putting back as a normal end.
let ending = false
async function finish(code) {
  if (ending) return
  ending = true
  try { await restoreState() } catch (err) { console.error(`could not put the settings back: ${err.message}. Run the check again to put them back.`) }
  if (!KEEP) {
    await cleanup().catch(err => console.error(`cleanup failed: ${err.message}`))
    // The admin routes worked the ranking out while the ISO products were in the store, and those
    // products were in the price comparison of the real ones: once more, without them.
    await refreshRanks(db).catch(err => console.error(`could not refresh the ranking: ${err.message}. Run "node scripts/catalog/rank-refresh.mjs".`))
  }
  await db.end().catch(() => {})
  process.exit(code)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(signal, () => { console.error(`\n${signal}: putting things back`); void finish(130) })
process.on('uncaughtException', err => { console.error(err); void finish(1) })
process.on('unhandledRejection', err => { console.error(err); void finish(1) })

async function profile(name, { verified = true, role = 'CUSTOMER' } = {}) {
  if (role !== 'CUSTOMER' && role !== 'MANAGER' && role !== 'STAFF') throw new Error(`the check does not seed a ${role}`)
  return one(
    `INSERT INTO profiles (id, email, name, role, email_verified_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, '${role}', $3, now(), now()) RETURNING id, email, name, role`,
    [mail(name), `ISO ${name}`, verified ? new Date() : null])
}
const slugify = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
let itemSeq = Number(`${ISO_SKU}00000`)
/**
 * One invented product. A seller's has a Daraz id and the SKU the catalog job would give it; `own`
 * makes it a hand-made product of a platform shop. Every one carries a cost price and a barcode,
 * so a leak of either shows.
 */
async function product(shopId, categoryId, label, { price = 500, sale = null, stock = 20, active = true, featured = false, images = ['/logo.png'], own = false, supplierId = null } = {}) {
  const itemId = String(++itemSeq)
  const p = { id: createId(), name: `ISO ${label}`, slug: `${TAG}-${slugify(label)}-${itemId}`, sku: own ? `ISO-${itemId}` : `DZ-${itemId}`, price, stock, shopId }
  await db.query(
    `INSERT INTO products (id, name, slug, description, price, sale_price, cost_price, stock, images, category_id, tags, is_active, is_new, is_featured,
                           track_inventory, brand, sku, barcode, supplier_id, shop_id, daraz_item_id, rating, review_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 111.11, $7, $8, $9, '{}', $10, false, $11, true, 'ISO Brand', $12, $13, $14, $15, $16, 0, 0, now(), now())`,
    [p.id, p.name, p.slug, `<p>Invented description of ${p.name}.</p>`, price, sale, stock, images, categoryId, active, featured, p.sku, `ISOBAR${itemId}`, supplierId, shopId, own ? null : itemId])
  return p
}
async function vendor(name, status = 'ACTIVE') {
  return one(
    `INSERT INTO vendors (id, name, contact_name, phone, email, pan, status, submitted_at, created_at, updated_at)
     VALUES ($1, $2, 'ISO Contact', '9800000000', $3, '100000000', $4, now(), now(), now()) RETURNING id, name`,
    [createId(), `ISO ${name}`, mail(name.toLowerCase()), status])
}
async function shop(vendorId, name) {
  return one(`INSERT INTO shops (id, vendor_id, name, slug, status, created_at, updated_at) VALUES ($1, $2, $3, $4, 'ACTIVE', now(), now()) RETURNING id, name, slug`,
    [createId(), vendorId, `ISO ${name}`, `${TAG}-${name.toLowerCase()}-${randomBytes(3).toString('hex')}`])
}
async function member(vendorId, profileId, isOwner, grants = []) {
  const m = await one('INSERT INTO vendor_members (id, vendor_id, profile_id, is_owner, created_at) VALUES ($1, $2, $3, $4, now()) RETURNING id', [createId(), vendorId, profileId, isOwner])
  for (const g of grants) await db.query('INSERT INTO shop_roles (id, member_id, shop_id, role) VALUES ($1, $2, $3, $4)', [createId(), m.id, g.shopId, g.role])
  return m
}
async function order(s, externalId, { status = 'ready_to_ship', items } = {}) {
  const list = items ?? [{ status }]
  const o = await one(
    `INSERT INTO marketplace_orders (id, shop, shop_id, external_id, status, items_count, total, customer_name, phone, city, address, placed_at, changed_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 500, 'ISO Customer', '9811111111', 'Kathmandu', 'ISO Street', now(), now(), now(), now()) RETURNING id`,
    [createId(), s.slug, s.id, externalId, items ? list.map(i => i.status).join(', ') : status, list.length])
  for (const [n, item] of list.entries()) {
    await db.query(
      `INSERT INTO marketplace_order_items (id, order_id, external_item_id, name, sku, variation, status, tracking_code) VALUES ($1, $2, $3, 'ISO item', 'ISO-SKU', 'Red', $4, $5)`,
      [createId(), o.id, `${externalId}-${n + 1}`, item.status, items ? `${externalId}-TRK${n + 1}` : `${externalId}-TRK`])
  }
  return o
}
async function invite(vendorId, email, grants, invitedBy) {
  const token = randomBytes(32).toString('hex')
  const row = await one(
    `INSERT INTO vendor_invites (id, vendor_id, email, grants, token_hash, expires_at, invited_by, created_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, now() + interval '7 days', $6, now()) RETURNING id`,
    [createId(), vendorId, email, JSON.stringify(grants), createHash('sha256').update(token).digest('hex'), invitedBy])
  return { id: row.id, token }
}

let exitCode = 0
try {
  const up = await fetch(`${BASE}/api/vendor/me`).catch(() => null)
  if (!up) throw new Error(`no server at ${BASE}: start it with "npm run dev" first`)

  await restoreState() // a run that was killed left its note: put that right first
  await cleanup()
  await saveState()
  const admin = await one(`SELECT id, email, name, role FROM profiles WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1`)
  if (!admin) throw new Error('the database has no ADMIN profile to act as')

  const aOwner = await profile('a-owner'), aPacker = await profile('a-packer')
  const bOwner = await profile('b-owner'), bManager = await profile('b-manager')
  const outsider = await profile('outsider')
  const A = await vendor('Alpha'), B = await vendor('Beta')
  const A1 = await shop(A.id, 'A1'), A2 = await shop(A.id, 'A2'), B1 = await shop(B.id, 'B1')
  const aOwnerSeat = await member(A.id, aOwner.id, true)
  const aPackerSeat = await member(A.id, aPacker.id, false, [{ shopId: A1.id, role: 'PACKER' }])
  await member(B.id, bOwner.id, true)
  const bManagerSeat = await member(B.id, bManager.id, false, [{ shopId: B1.id, role: 'MANAGER' }])
  const oA1 = await order(A1, 'ISO-A1-1'), oA2 = await order(A2, 'ISO-A2-1'), oB1 = await order(B1, 'ISO-B1-1')
  const bInvite = await invite(B.id, mail('b-invitee'), [{ shopId: B1.id, role: 'PACKER' }], bOwner.id)
  // A sealed-looking token on B's shop: if any response ever carries it, that is a leak.
  const SECRET_MARK = `v1.${TAG}leak.${randomBytes(6).toString('hex')}`
  await db.query(`INSERT INTO daraz_connections (id, shop_id, seller_id, account_name, tokens_enc, status, connected_at, updated_at) VALUES ($1, $2, $3, 'ISO Daraz', $4, 'CONNECTED', now(), now())`,
    [createId(), B1.id, `${TAG}-${randomBytes(4).toString('hex')}`, SECRET_MARK])
  for (const s of [A1, B1]) await db.query(`INSERT INTO sync_runs (id, job, status, trigger, changes, summary, started_at, finished_at, shop_id) VALUES ($1, 'orders', 'OK', 'schedule', 1, $2, now(), now(), $3)`, [createId(), `${s.name}: 1 new`, s.id])

  const snapshotB = async () => JSON.stringify({
    shop: await one('SELECT name, status, phone, pickup_address, holiday_start, holiday_end, maintenance_since, maintenance_until, maintenance_by FROM shops WHERE id = $1', [B1.id]),
    members: await q('SELECT id, is_owner FROM vendor_members WHERE vendor_id = $1 ORDER BY id', [B.id]),
    roles: await q('SELECT r.shop_id, r.role FROM shop_roles r JOIN vendor_members m ON m.id = r.member_id WHERE m.vendor_id = $1 ORDER BY r.id', [B.id]),
    invites: await q('SELECT id, accepted_at FROM vendor_invites WHERE vendor_id = $1 ORDER BY id', [B.id]),
    orders: await q('SELECT id, status, label_printed_at, invoice_printed_at, pick_list_printed_at FROM marketplace_orders WHERE shop_id = $1', [B1.id]),
    items: await q('SELECT i.id, i.label_printed_at FROM marketplace_order_items i JOIN marketplace_orders o ON o.id = i.order_id WHERE o.shop_id = $1 ORDER BY i.id', [B1.id]),
  })
  const beforeB = await snapshotB()

  // ── 1. Signed out, and people with no vendor ──────────────────────────────
  check('signed-out caller gets 401', (await call(null, 'GET', '/api/vendor/shops')).status === 401)
  // A print opens in its own tab, so its refusal is a page a seller can read; the other two answer JSON.
  for (const [how, r] of [['JSON', await print(null, 'pick-list', [oB1.id])], ['form', await callForm(null, PRINT, { kind: 'pick-list', ids: oB1.id })]]) {
    check('signed-out print gets a readable page, not JSON', r.status === 401 && isPage(r) && r.json === null && r.text.includes('signed out'), `${how}: ${r.status} ${header(r, 'content-type')}`)
  }
  for (const [path, body] of [[MARKS, { orderIds: [oB1.id], kind: 'label', printed: true }], [TICKED, { orderIds: [oB1.id] }]]) {
    const r = await call(null, 'POST', path, body)
    check('signed-out caller gets 401', r.status === 401 && typeof r.json?.error === 'string', `POST ${path}: ${r.status}`)
  }
  for (const [method, path, body] of [
    ['GET', '/api/vendor/shops'], ['POST', '/api/vendor/shops', { name: 'Nope' }], ['GET', '/api/vendor/orders'], ['GET', `/api/vendor/orders/${oB1.id}`],
    ['GET', '/api/vendor/sync-log'], ['GET', '/api/vendor/team'], ['POST', '/api/vendor/team/invites', { email: mail('x'), grants: [{ shopId: null, role: 'PACKER' }] }],
    ['GET', '/api/vendor/account'], ['PATCH', '/api/vendor/account', { phone: '9800000001' }], ['GET', `/api/vendor/shops/${B1.id}`],
    ['PATCH', `/api/vendor/shops/${B1.id}`, { name: 'Hijack' }], ['DELETE', `/api/vendor/shops/${B1.id}`], ['DELETE', `/api/vendor/team/members/${bManagerSeat.id}`],
    ...KINDS.map(kind => ['POST', PRINT, { kind, ids: [oB1.id] }]),
    ['POST', MARKS, { orderIds: [oB1.id], kind: 'label', printed: true }], ['POST', TICKED, { orderIds: [oB1.id] }],
  ]) {
    const r = await call(outsider, method, path, body)
    // The print route's refusal is a page, as every answer of it is.
    check(`a customer with no vendor is refused ${method} ${path}`, r.status === 403 && (path !== PRINT || (isPage(r) && !r.text.includes('ISO-B1-1'))), `${body?.kind ?? ''} ${r.status}`)
  }
  const outsiderMe = await call(outsider, 'GET', '/api/vendor/me')
  check('a customer with no vendor sees no vendor in /me', outsiderMe.status === 200 && outsiderMe.json?.vendor === null)
  check('a customer cannot switch into a vendor', (await call(outsider, 'POST', '/api/vendor/switch', { vendorId: B.id })).status === 403)
  check('a customer cannot open the admin vendors API', refused(await call(aOwner, 'GET', '/api/admin/vendors')))
  check('a customer cannot change a vendor through the admin API', refused(await call(aOwner, 'PATCH', `/api/admin/vendors/${B.id}`, { action: 'suspend' })))

  // ── 2. Owner of A reaching for B ──────────────────────────────────────────
  const aShops = await call(aOwner, 'GET', '/api/vendor/shops')
  check('owner of A lists exactly A\'s shops', aShops.status === 200 && aShops.json.shops.length === 2 && aShops.json.shops.every(s => [A1.id, A2.id].includes(s.id)))
  const aOrders = await call(aOwner, 'GET', '/api/vendor/orders?state=')
  check('owner of A lists exactly A\'s orders', aOrders.status === 200 && aOrders.json.total === 2 && aOrders.json.orders.every(o => o.shopId !== B1.id))
  check('owner of A: B\'s shop is not found', refused(await call(aOwner, 'GET', `/api/vendor/shops/${B1.id}`)))
  check('owner of A cannot edit B\'s shop', refused(await call(aOwner, 'PATCH', `/api/vendor/shops/${B1.id}`, { name: 'Hijacked' })))
  check('owner of A cannot pause B\'s shop', refused(await call(aOwner, 'PATCH', `/api/vendor/shops/${B1.id}`, { status: 'PAUSED' })))
  check('owner of A cannot remove B\'s shop', refused(await call(aOwner, 'DELETE', `/api/vendor/shops/${B1.id}`)))
  // Store status (shop holiday and maintenance): another vendor's shop is not found, whatever the caller owns.
  const modeDay = n => new Date(Date.now() + 345 * 60000 + n * 86400000).toISOString().slice(0, 10)
  const HOLIDAY = id => `/api/vendor/shops/${id}/holiday`, MAINT = id => `/api/vendor/shops/${id}/maintenance`
  check('owner of A cannot read B\'s store status', (await call(aOwner, 'GET', HOLIDAY(B1.id))).status === 404)
  check('owner of A cannot set a holiday on B\'s shop', (await call(aOwner, 'PUT', HOLIDAY(B1.id), { start: modeDay(2), end: modeDay(4) })).status === 404)
  check('owner of A cannot end a holiday of B\'s shop', (await call(aOwner, 'DELETE', HOLIDAY(B1.id))).status === 404)
  check('owner of A cannot switch maintenance on B\'s shop', (await call(aOwner, 'PUT', MAINT(B1.id), { on: true })).status === 404)
  check('a packer of A1 cannot set a holiday or maintenance on it',
    (await call(aPacker, 'PUT', HOLIDAY(A1.id), { start: modeDay(2), end: modeDay(4) })).status === 403 && (await call(aPacker, 'PUT', MAINT(A1.id), { on: true })).status === 403)
  check('a manager of B1 cannot set or end a holiday on it',
    (await call(bManager, 'PUT', HOLIDAY(B1.id), { start: modeDay(2), end: modeDay(4) })).status === 403 && (await call(bManager, 'DELETE', HOLIDAY(B1.id))).status === 403)
  check('a manager of B1 cannot reach A\'s shop', (await call(bManager, 'PUT', MAINT(A1.id), { on: true })).status === 404)
  // The limits: 31 days, a start today, and a last day before the first are refused with a sentence.
  for (const [why, body] of [['31 days', { start: modeDay(2), end: modeDay(32) }], ['today', { start: modeDay(0), end: modeDay(1) }], ['backwards', { start: modeDay(5), end: modeDay(3) }], ['no dates', {}]]) {
    const r = await call(bOwner, 'PUT', HOLIDAY(B1.id), body)
    check('a holiday outside the limits is refused', r.status === 400 && typeof r.json?.error === 'string', `${why}: ${r.status}`)
  }
  // While Bala Pasa holds the shop closed, its own vendor can change nothing, and the hold stays.
  await db.query(`UPDATE shops SET maintenance_by = 'ADMIN', maintenance_since = (now() AT TIME ZONE 'UTC'), maintenance_note = 'ISO hold' WHERE id = $1`, [B1.id])
  const HOLD = 'Bala Pasa has closed this shop. Contact us to reopen it.'
  for (const [what, r] of [
    ['set a holiday', await call(bOwner, 'PUT', HOLIDAY(B1.id), { start: modeDay(2), end: modeDay(4) })],
    ['end a holiday', await call(bOwner, 'DELETE', HOLIDAY(B1.id))],
    ['switch maintenance on', await call(bManager, 'PUT', MAINT(B1.id), { on: true })],
    ['switch maintenance off', await call(bManager, 'PUT', MAINT(B1.id), { on: false })],
  ]) check('under an admin hold the vendor cannot ' + what, r.status === 403 && r.json?.error === HOLD, `${r.status} ${r.json?.error}`)
  const heldRow = await one('SELECT maintenance_by, maintenance_note, holiday_start FROM shops WHERE id = $1', [B1.id])
  check('the admin hold is still there', heldRow.maintenance_by === 'ADMIN' && heldRow.maintenance_note === 'ISO hold' && heldRow.holiday_start === null)
  await db.query('UPDATE shops SET maintenance_by = NULL, maintenance_since = NULL, maintenance_note = NULL WHERE id = $1', [B1.id])
  // And its own people can: the manager switches maintenance on and off, the hours do not come back.
  const on = await call(bManager, 'PUT', MAINT(B1.id), { on: true })
  check('a manager of B1 switches maintenance on', on.status === 200 && on.json?.mode === 'maintenance' && on.json?.adminHold === false && typeof on.json?.maintenanceEndsAt === 'string', `${on.status}`)
  const off = await call(bManager, 'PUT', MAINT(B1.id), { on: false })
  check('a manager of B1 switches maintenance off', off.status === 200 && off.json?.mode === null, `${off.status}`)
  check('owner of A: B\'s order is not found', refused(await call(aOwner, 'GET', `/api/vendor/orders/${oB1.id}`)))
  const viaFilter = await call(aOwner, 'GET', `/api/vendor/orders?state=&shopId=${B1.id}`)
  check('owner of A filtering by B\'s shop gets nothing', viaFilter.status === 200 && viaFilter.json.total === 0)
  const viaSearch = await call(aOwner, 'GET', '/api/vendor/orders?state=&q=ISO-B1')
  check('owner of A searching for B\'s order number gets nothing', viaSearch.status === 200 && viaSearch.json.total === 0)
  const logB = await call(aOwner, 'GET', `/api/vendor/sync-log?shopId=${B1.id}`)
  check('owner of A sees no runs of B\'s shop', logB.status === 200 && logB.json.runs.length === 0)
  const logAll = await call(aOwner, 'GET', '/api/vendor/sync-log')
  check('owner of A: the sync log holds only A\'s runs', logAll.status === 200 && logAll.json.runs.length === 1 && logAll.json.runs[0].shopId === A1.id)
  check('owner of A cannot change B\'s member', refused(await call(aOwner, 'PATCH', `/api/vendor/team/members/${bManagerSeat.id}`, { isOwner: true })))
  check('owner of A cannot remove B\'s member', refused(await call(aOwner, 'DELETE', `/api/vendor/team/members/${bManagerSeat.id}`)))
  check('owner of A cannot cancel B\'s invite', refused(await call(aOwner, 'DELETE', `/api/vendor/team/invites/${bInvite.id}`)))
  check('owner of A cannot invite someone onto B\'s shop', (await call(aOwner, 'POST', '/api/vendor/team/invites', { email: mail('a-new'), grants: [{ shopId: B1.id, role: 'MANAGER' }] })).status === 400)
  check('owner of A cannot give a member a role on B\'s shop', (await call(aOwner, 'PATCH', `/api/vendor/team/members/${aPackerSeat.id}`, { grants: [{ shopId: B1.id, role: 'MANAGER' }] })).status === 400)
  check('owner of A cannot switch into B', (await call(aOwner, 'POST', '/api/vendor/switch', { vendorId: B.id })).status === 403)
  const aTeam = await call(aOwner, 'GET', '/api/vendor/team')
  check('owner of A: the team list holds only A\'s people', aTeam.status === 200 && aTeam.json.members.length === 2 && !aTeam.text.includes(mail('b-')))

  // Printing. None of this reaches Daraz: A's shops are not connected, and B's tokens cannot be opened.
  for (const kind of KINDS) {
    const r = await print(aOwner, kind, [oB1.id])
    check('owner of A cannot print B\'s order', r.status === 404 && isPage(r) && !r.text.includes('ISO-B1-1'), `${kind}: ${r.status}`)
  }
  const mixedIds = [oA1.id, oA2.id, oB1.id]
  const onlyA = r => r.status === 200 && r.text.includes('ISO-A1-1') && r.text.includes('ISO-A2-1') && !r.text.includes('ISO-B1-1') && !r.text.includes(B1.name) && !r.text.includes('ISO Street')
  const pick = await print(aOwner, 'pick-list', mixedIds)
  check('owner of A printing a mixed pick list gets only A\'s orders', onlyA(pick), `${pick.status}`)
  const csp = header(pick, 'content-security-policy')
  // Our pick list carries two <meta> tags of its own, the character set and the viewport: those two and no other.
  const metas = pick.text.match(/<meta[^>]*>/gi) ?? []
  check('a pick list is served locked down',
    csp.startsWith('sandbox') && !csp.includes('allow-same-origin') && csp.includes('script-src \'nonce-') && header(pick, 'cache-control') === 'no-store'
    && pick.text.split(/<meta/i).length - 1 === 2 && metas.join('') === '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' && !/http-equiv/i.test(pick.text),
    `${csp.slice(0, 40)} | ${header(pick, 'cache-control')} | ${metas.join('')}`)
  check('printing marks only the caller\'s orders',
    (await marks(oA1.id)).pick_list_printed_at !== null && (await marks(oA2.id)).pick_list_printed_at !== null && unmarked(await marks(oB1.id)) && (await itemMarks(oB1.id)).every(m => m === null))
  const repeat = await print(aOwner, 'pick-list', [oA1.id])
  const reprinted = await print(aOwner, 'pick-list', [oA1.id], { reprint: '1' })
  check('an order already printed is left out unless "print again" is chosen',
    repeat.status === 409 && isPage(repeat) && repeat.text.includes('Already printed at') && reprinted.status === 200 && reprinted.text.includes('ISO-A1-1'), `${repeat.status} then ${reprinted.status}`)
  const byForm = await callForm(aOwner, PRINT, { kind: 'pick-list', ids: mixedIds.join(','), paper: '', reprint: '1', ask: '' })
  check('a pick list by form post works the same', onlyA(byForm) && isPage(byForm), `${byForm.status}`)

  const markB = await mark(aOwner, [oB1.id], 'label', true)
  const markMixed = await mark(aOwner, [oA2.id, oB1.id], 'label', true)
  const a2Items = await itemMarks(oA2.id)
  check('owner of A cannot mark B\'s order',
    markB.status === 404 && markMixed.status === 200 && markMixed.json?.updated === 1 && a2Items.length === 1 && a2Items.every(m => m !== null) && (await marks(oA2.id)).label_printed_at !== null
    && unmarked(await marks(oB1.id)) && (await itemMarks(oB1.id)).every(m => m === null), `${markB.status} then ${markMixed.status} ${markMixed.text.slice(0, 60)}`)
  for (const kind of ['invoice', 'pick-list']) {
    check('owner of A cannot mark B\'s order', (await mark(aOwner, [oB1.id], kind, true)).status === 404 && (await mark(aOwner, [oB1.id], kind, false)).status === 404, kind)
  }
  const ticked = await call(aOwner, 'POST', TICKED, { orderIds: [oA1.id, oB1.id] })
  check('owner of A asking about ticked orders sees only their own',
    ticked.status === 200 && ticked.json?.orders?.length === 1 && ticked.json.orders[0].id === oA1.id && ticked.json.shops.every(sh => sh.id === A1.id)
    && !ticked.text.includes('ISO-B1-1') && !ticked.text.includes(B1.name) && !ticked.text.includes(B1.id), `${ticked.status}`)
  for (const kind of KINDS) {
    const r = await call(aOwner, 'GET', `/api/vendor/orders?unprinted=${kind}&shopId=${B1.id}`)
    check('owner of A filtering "not printed" by B\'s shop gets nothing', r.status === 200 && r.json.total === 0 && r.json.orders.length === 0, `${kind}: ${r.status}`)
  }

  // Two more orders in A1, seeded only now so the counts above are untouched; removed again below.
  await clearMarks(A1.id)
  const oA1s = await order(A1, 'ISO-A1-SHIPPED', { status: 'shipped' })
  const oA1m = await order(A1, 'ISO-A1-MIXED', { items: [{ status: 'ready_to_ship' }, { status: 'canceled' }] })
  const todo = kind => call(aOwner, 'GET', `/api/vendor/orders?unprinted=${kind}&shopId=${A1.id}`)
  const TODO = 'ISO-A1-1 ISO-A1-MIXED'
  const todoLabel = await todo('label')
  check('"not printed" is a to-do list', todoLabel.status === 200 && todoLabel.json.total === 2 && numbers(todoLabel) === TODO, `label: ${numbers(todoLabel)}`)
  // Printing takes orders off this list, which can leave its reader on a page that is no longer there.
  const pastEnd = await call(aOwner, 'GET', `/api/vendor/orders?unprinted=label&shopId=${A1.id}&page=3`)
  check('a page past the end of "not printed" answers with the last page, not an empty one',
    pastEnd.status === 200 && pastEnd.json.total === 2 && pastEnd.json.page === 1 && pastEnd.json.totalPages === 1 && numbers(pastEnd) === TODO,
    `${pastEnd.status}, page ${pastEnd.json?.page} of ${pastEnd.json?.totalPages}: ${numbers(pastEnd)}`)
  // The mixed order's status contains "cancel", so Open alone would hide it: while "Not printed" is on, Open is ignored.
  const todoOpen = await call(aOwner, 'GET', `/api/vendor/orders?unprinted=label&shopId=${A1.id}&state=open`)
  const openOnly = await call(aOwner, 'GET', `/api/vendor/orders?shopId=${A1.id}&state=open`)
  check('"not printed" is a to-do list', todoOpen.status === 200 && numbers(todoOpen) === TODO && !numbers(openOnly).includes('ISO-A1-MIXED'), `label with state=open: ${numbers(todoOpen)} | open alone: ${numbers(openOnly)}`)
  for (const kind of ['pick-list', 'invoice']) {
    const r = await todo(kind)
    check('"not printed" is a to-do list', r.status === 200 && numbers(r) === TODO, `${kind}: ${numbers(r)}`)
  }
  const handOn = await mark(aOwner, [oA1.id], 'label', true)
  const afterOn = await todo('label')
  const handOff = await mark(aOwner, [oA1.id], 'label', false)
  const afterOff = await todo('label')
  check('marking a label by hand takes the order off the to-do list and unmarking brings it back',
    handOn.status === 200 && numbers(afterOn) === 'ISO-A1-MIXED' && handOff.status === 200 && numbers(afterOff) === TODO
    && (await itemMarks(oA1.id)).every(m => m === null) && (await marks(oA1.id)).label_printed_at === null, `${handOn.status} "${numbers(afterOn)}" then ${handOff.status} "${numbers(afterOff)}"`)

  for (const kind of ['label', 'invoice']) {
    const r = await print(aOwner, kind, [oA1.id])
    check(`a${kind === 'label' ? '' : 'n'} ${kind} for a shop that is not connected ends before Daraz`,
      r.status === 409 && isPage(r) && r.text.includes('not connected to Daraz') && unmarked(await marks(oA1.id)) && (await itemMarks(oA1.id)).every(m => m === null), `${r.status}`)
  }
  const shippedLabel = await print(aOwner, 'label', [oA1s.id])
  check('a label for an order that already shipped is not asked for', shippedLabel.status === 409 && shippedLabel.text.includes('already been shipped') && unmarked(await marks(oA1s.id)), `${shippedLabel.status}`)
  for (const kind of ['label', 'invoice']) {
    const r = await print(bOwner, kind, [oB1.id])
    check(`a shop whose tokens cannot be opened fails closed${kind === 'label' ? '' : ' (invoice)'}`,
      r.status === 503 && isPage(r) && r.text.includes('not set up on this server') && !r.text.includes(SECRET_MARK) && unmarked(await marks(oB1.id)) && (await itemMarks(oB1.id)).every(m => m === null), `${r.status}`)
  }
  const fromElsewhere = await call(aOwner, 'POST', PRINT, { kind: 'pick-list', ids: [oA1.id] }, { 'Sec-Fetch-Site': 'cross-site' })
  check('a print request from another site is refused',
    fromElsewhere.status === 403 && isPage(fromElsewhere) && fromElsewhere.text.includes('not started from the orders list') && (await marks(oA1.id)).pick_list_printed_at === null, `${fromElsewhere.status}`)
  await db.query('DELETE FROM marketplace_orders WHERE id = ANY($1::text[])', [[oA1s.id, oA1m.id]])
  await clearMarks(A1.id)
  // Also proves that no printed mark reached B's orders or items.
  check('nothing of B changed', (await snapshotB()) === beforeB)

  // ── 2b. Daraz connect: replayed, expired, tampered or someone else's state stores nothing ──
  await darazConnectChecks({ db, q, call, check, notes, A, B, A1, A2, B1, aOwner, aPacker, bOwner, bManager })

  // ── 3. A packer held to "orders of my shop" ───────────────────────────────
  const pShops = await call(aPacker, 'GET', '/api/vendor/shops')
  check('packer sees only their shop', pShops.status === 200 && pShops.json.shops.length === 1 && pShops.json.shops[0].id === A1.id && pShops.json.canAdd === false)
  const pOrders = await call(aPacker, 'GET', '/api/vendor/orders?state=')
  check('packer sees only their shop\'s orders', pOrders.status === 200 && pOrders.json.total === 1 && pOrders.json.orders[0].shopId === A1.id)
  const pOther = await call(aPacker, 'GET', `/api/vendor/orders?state=&shopId=${A2.id}`)
  check('packer filtering by the other shop gets nothing', pOther.status === 200 && pOther.json.total === 0)
  check('packer: an order of the other shop is not found', refused(await call(aPacker, 'GET', `/api/vendor/orders/${oA2.id}`)))
  check('packer: the other shop is not found', refused(await call(aPacker, 'GET', `/api/vendor/shops/${A2.id}`)))
  check('packer cannot edit shop details', refused(await call(aPacker, 'PATCH', `/api/vendor/shops/${A1.id}`, { name: 'Packed' })))
  check('packer cannot pause a shop', refused(await call(aPacker, 'PATCH', `/api/vendor/shops/${A1.id}`, { status: 'PAUSED' })))
  check('packer cannot remove a shop', refused(await call(aPacker, 'DELETE', `/api/vendor/shops/${A1.id}`)))
  check('packer cannot add a shop', (await call(aPacker, 'POST', '/api/vendor/shops', { name: 'Side shop' })).status === 403)
  check('packer cannot read the sync log', (await call(aPacker, 'GET', '/api/vendor/sync-log')).status === 403)
  check('packer cannot read the team', (await call(aPacker, 'GET', '/api/vendor/team')).status === 403)
  check('packer cannot invite', (await call(aPacker, 'POST', '/api/vendor/team/invites', { email: mail('p-new'), grants: [{ shopId: A1.id, role: 'PACKER' }] })).status === 403)
  check('packer cannot promote themselves', (await call(aPacker, 'PATCH', `/api/vendor/team/members/${aPackerSeat.id}`, { isOwner: true })).status === 403)
  check('packer cannot read the account', (await call(aPacker, 'GET', '/api/vendor/account')).status === 403)
  check('packer cannot change the account', (await call(aPacker, 'PATCH', '/api/vendor/account', { phone: '9800000002' })).status === 403)
  const a2Marks = async () => JSON.stringify([await marks(oA2.id), await itemMarks(oA2.id)])
  const a2Before = await a2Marks()
  const packerPick = await print(aPacker, 'pick-list', [oA1.id])
  check('packer can print a pick list for their shop', packerPick.status === 200 && packerPick.text.includes('ISO-A1-1') && (await marks(oA1.id)).pick_list_printed_at !== null, `${packerPick.status}`)
  const packerMark = await mark(aPacker, [oA1.id], 'invoice', true)
  check('packer can mark their shop\'s order', packerMark.status === 200 && packerMark.json?.updated === 1 && (await marks(oA1.id)).invoice_printed_at !== null, `${packerMark.status}`)
  for (const kind of KINDS) {
    const r = await print(aPacker, kind, [oA2.id])
    check('packer cannot print an order of the other shop', r.status === 404 && isPage(r) && !r.text.includes('ISO-A2-1'), `${kind}: ${r.status}`)
  }
  const packerMixed = await print(aPacker, 'pick-list', [oA1.id, oA2.id], { reprint: '1' })
  check('packer printing a mixed pick list gets only their shop', packerMixed.status === 200 && packerMixed.text.includes('ISO-A1-1') && !packerMixed.text.includes('ISO-A2-1') && !packerMixed.text.includes(A2.name), `${packerMixed.status}`)
  for (const kind of KINDS) {
    const r = await mark(aPacker, [oA2.id], kind, true)
    check('packer cannot mark an order of the other shop', r.status === 404 && (await a2Marks()) === a2Before, `${kind}: ${r.status}`)
  }
  const packerBoth = await mark(aPacker, [oA1.id, oA2.id], 'label', true)
  check('packer cannot mark an order of the other shop', packerBoth.status === 200 && packerBoth.json?.updated === 1 && (await a2Marks()) === a2Before, `mixed: ${packerBoth.status} ${packerBoth.text.slice(0, 60)}`)
  const packerTicked = await call(aPacker, 'POST', TICKED, { orderIds: [oA2.id] })
  check('packer asking about a ticked order of the other shop gets nothing',
    packerTicked.status === 200 && packerTicked.json?.orders?.length === 0 && packerTicked.json.shops.length === 0 && !packerTicked.text.includes('ISO-A2-1') && !packerTicked.text.includes(A2.name), `${packerTicked.status}`)
  const packerTodo = await call(aPacker, 'GET', `/api/vendor/orders?unprinted=pick-list&shopId=${A2.id}`)
  check('packer filtering "not printed" by the other shop gets nothing', packerTodo.status === 200 && packerTodo.json.total === 0, `${packerTodo.status}`)
  const a1Now = await one('SELECT name, status FROM shops WHERE id = $1', [A1.id])
  check('the packer\'s attempts changed nothing', a1Now.name === 'ISO A1' && a1Now.status === 'ACTIVE' && (await q('SELECT 1 FROM shops WHERE vendor_id = $1', [A.id])).length === 2)

  // ── 4. A manager: shop details and the log, not the team ──────────────────
  check('manager can edit their shop\'s details', (await call(bManager, 'PATCH', `/api/vendor/shops/${B1.id}`, { phone: '9822222222' })).status === 200)
  await db.query('UPDATE shops SET phone = NULL WHERE id = $1', [B1.id])
  check('manager can read the sync log', (await call(bManager, 'GET', '/api/vendor/sync-log')).status === 200)
  check('manager cannot pause a shop', refused(await call(bManager, 'PATCH', `/api/vendor/shops/${B1.id}`, { status: 'PAUSED' })))
  check('manager cannot read the team', (await call(bManager, 'GET', '/api/vendor/team')).status === 403)
  check('manager cannot add a shop', (await call(bManager, 'POST', '/api/vendor/shops', { name: 'Side shop' })).status === 403)

  // ── 5. Owners and invites ─────────────────────────────────────────────────
  const demote = await call(aOwner, 'PATCH', `/api/vendor/team/members/${aOwnerSeat.id}`, { isOwner: false })
  check('the only owner cannot give up ownership', demote.status === 409 && demote.json?.error === 'A vendor needs at least one owner', `${demote.status} ${demote.text.slice(0, 80)}`)
  const leave = await call(aOwner, 'DELETE', `/api/vendor/team/members/${aOwnerSeat.id}`)
  check('the only owner cannot be removed', leave.status === 409 && leave.json?.error === 'A vendor needs at least one owner')
  check('ownership cannot be handed out through grants', (await call(aOwner, 'PATCH', `/api/vendor/team/members/${aPackerSeat.id}`, { grants: [{ shopId: A1.id, role: 'OWNER' }] })).status === 400)

  const wrongPerson = await call(outsider, 'POST', '/api/vendor/invites/accept', { token: bInvite.token })
  check('an invite cannot be accepted by a different email address', wrongPerson.status === 409 && wrongPerson.json?.error === 'This invite was sent to a different email address', `${wrongPerson.status} ${wrongPerson.text.slice(0, 80)}`)
  check('the failed accept created no membership', !(await one('SELECT 1 AS x FROM vendor_members WHERE vendor_id = $1 AND profile_id = $2', [B.id, outsider.id])))
  check('a made-up invite token is refused', (await call(outsider, 'POST', '/api/vendor/invites/accept', { token: 'f'.repeat(64) })).status === 404)

  // ── 6. The whole way in: apply, approve, add a shop, invite, accept ───────
  const applicant = await profile('applicant', { verified: false })
  const application = { name: 'ISO Gamma', contactName: 'ISO Applicant', phone: '9833333333', email: mail('gamma'), pan: '200000000' }
  check('an incomplete application is refused', (await call(applicant, 'POST', '/api/vendor/apply', { ...application, pan: '' })).status === 400)
  const applied = await call(applicant, 'POST', '/api/vendor/apply', application)
  check('an unverified applicant\'s application is saved but not submitted', applied.status === 201 && applied.json?.submitted === false, `${applied.status} ${applied.text.slice(0, 80)}`)
  check('a second application while one is open is refused', (await call(applicant, 'POST', '/api/vendor/apply', application)).status === 409)
  const pendingMe = await call(applicant, 'GET', '/api/vendor/me')
  check('the applicant sees a pending, unsubmitted vendor', pendingMe.json?.vendor?.status === 'PENDING' && pendingMe.json.vendor.submitted === false)
  check('a pending vendor cannot use the panel', (await call(applicant, 'GET', '/api/vendor/shops')).status === 403)
  const G = applied.json.vendorId
  const hidden = await call(admin, 'GET', '/api/admin/vendors?status=PENDING')
  check('an unsubmitted application is not shown to the admin as pending', hidden.status === 200 && !hidden.json.vendors.some(v => v.id === G))
  // Confirming the email is what submits it; done here in the database, as the link would.
  await db.query('UPDATE profiles SET email_verified_at = now() WHERE id = $1', [applicant.id])
  await db.query('UPDATE vendors SET submitted_at = now() WHERE id = $1', [G])
  const shown = await call(admin, 'GET', '/api/admin/vendors?status=PENDING')
  check('a submitted application is shown to the admin as pending', shown.json.vendors.some(v => v.id === G))
  check('an admin cannot suspend a vendor that is only pending', (await call(admin, 'PATCH', `/api/admin/vendors/${G}`, { action: 'suspend' })).status === 409)
  const approved = await call(admin, 'PATCH', `/api/admin/vendors/${G}`, { action: 'approve', note: 'Welcome' })
  check('the admin approves the application', approved.status === 200 && approved.json?.status === 'ACTIVE')
  const newShop = await call(applicant, 'POST', '/api/vendor/shops', { name: 'ISO Gamma Shop' })
  check('the approved owner adds a shop', newShop.status === 201 && /^iso-gamma-shop/.test(newShop.json?.slug ?? ''), `${newShop.status} ${newShop.text.slice(0, 80)}`)
  check('a shop with no name is refused', (await call(applicant, 'POST', '/api/vendor/shops', { name: ' ' })).status === 400)
  const G1 = newShop.json.id
  const invitee = await profile('g-packer')
  const sent = await call(applicant, 'POST', '/api/vendor/team/invites', { email: invitee.email, grants: [{ shopId: G1, role: 'PACKER' }] })
  check('the owner invites a packer', sent.status === 201)
  const listed = await call(applicant, 'GET', '/api/vendor/team')
  check('the invite is listed as waiting', listed.json?.invites?.some(i => i.email === invitee.email))
  // The emailed token is only stored hashed, so the accept step uses an invite seeded with a known one.
  await db.query('DELETE FROM vendor_invites WHERE vendor_id = $1', [G])
  const gInvite = await invite(G, invitee.email, [{ shopId: G1, role: 'PACKER' }], applicant.id)
  const joined = await call(invitee, 'POST', '/api/vendor/invites/accept', { token: gInvite.token })
  check('the invited address accepts the invite', joined.status === 200 && joined.json?.vendorId === G, `${joined.status} ${joined.text.slice(0, 80)}`)
  const again = await call(invitee, 'POST', '/api/vendor/invites/accept', { token: gInvite.token })
  check('an invite works once', again.status === 409 && again.json?.error === 'This invite has already been used')
  const packerMe = await call(invitee, 'GET', '/api/vendor/me')
  check('the new packer may see orders and nothing else', packerMe.json?.can?.orders === true && !packerMe.json.can.team && !packerMe.json.can.syncLog && !packerMe.json.can.account && !packerMe.json.can.shops)
  check('the new packer cannot open the team', (await call(invitee, 'GET', '/api/vendor/team')).status === 403)
  const removed = await call(applicant, 'DELETE', `/api/vendor/shops/${G1}`)
  check('a shop with no orders is deleted outright', removed.status === 200 && removed.json?.removed === 'deleted')

  // Inviting the same address again replaces the older invite and must never delete the new one.
  let survived = 0
  for (let n = 0; n < 8; n++) {
    const re = await call(applicant, 'POST', '/api/vendor/team/invites', { email: mail('g-repeat'), grants: [{ shopId: null, role: 'PACKER' }] })
    const rows = await q('SELECT id FROM vendor_invites WHERE vendor_id = $1 AND email = $2 AND accepted_at IS NULL', [G, mail('g-repeat')])
    if (re.status === 201 && rows.length === 1 && rows[0].id === re.json?.id) survived++
  }
  check('re-inviting an address always leaves exactly the newest invite', survived === 8, `${survived} of 8`)

  // ── 7. A shop with history is archived, never deleted ─────────────────────
  const archived = await call(bOwner, 'DELETE', `/api/vendor/shops/${B1.id}`)
  const b1After = await one('SELECT s.status, c.tokens_enc, c.status AS conn FROM shops s JOIN daraz_connections c ON c.shop_id = s.id WHERE s.id = $1', [B1.id])
  check('removing a shop that has orders archives it', archived.status === 200 && archived.json?.removed === 'archived' && b1After?.status === 'ARCHIVED')
  check('archiving deletes the Daraz tokens and disconnects', b1After?.tokens_enc === null && b1After?.conn === 'DISCONNECTED')
  check('the archived shop\'s orders are kept', (await q('SELECT 1 FROM marketplace_orders WHERE shop_id = $1', [B1.id])).length === 1)
  check('an archived shop leaves the owner\'s list', (await call(bOwner, 'GET', '/api/vendor/shops')).json?.shops?.length === 0)
  await db.query(`UPDATE shops SET status = 'ACTIVE' WHERE id = $1`, [B1.id])
  await db.query(`UPDATE daraz_connections SET status = 'CONNECTED', tokens_enc = $2 WHERE shop_id = $1`, [B1.id, SECRET_MARK])

  // ── 8. Taking access away works on the next request, with the same token ──
  check('before suspension the owner of A is let in', (await call(aOwner, 'GET', '/api/vendor/shops')).status === 200)
  const suspended = await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { action: 'suspend' })
  check('the admin suspends A', suspended.status === 200 && suspended.json?.status === 'SUSPENDED')
  const locked = await call(aOwner, 'GET', '/api/vendor/shops')
  check('a suspended vendor\'s owner is refused at once', locked.status === 403 && locked.json?.status === 'SUSPENDED')
  check('a suspended vendor\'s packer is refused at once', (await call(aPacker, 'GET', '/api/vendor/orders')).status === 403)
  check('a suspended vendor\'s owner cannot add a shop', (await call(aOwner, 'POST', '/api/vendor/shops', { name: 'While suspended' })).status === 403)
  await clearMarks(A1.id)
  for (const kind of KINDS) {
    const r = await print(aPacker, kind, [oA1.id], { reprint: '1' })
    check('a suspended vendor\'s packer cannot print', r.status === 403 && isPage(r) && !r.text.includes('ISO-A1-1'), `${kind}: ${r.status}`)
  }
  check('a suspended vendor\'s packer cannot mark', (await mark(aPacker, [oA1.id], 'pick-list', true)).status === 403)
  check('a suspended vendor\'s packer cannot ask about ticked orders', (await call(aPacker, 'POST', TICKED, { orderIds: [oA1.id] })).status === 403)
  check('nothing was marked while A was suspended', unmarked(await marks(oA1.id)) && (await itemMarks(oA1.id)).every(m => m === null))
  const syncable = await q(
    `SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id JOIN daraz_connections c ON c.shop_id = s.id
      WHERE c.status = 'CONNECTED' AND s.status = 'ACTIVE' AND v.status = 'ACTIVE' AND v.id = ANY($1::text[])`, [[A.id, B.id]])
  check('the orders job would sync B\'s connected shop and none of suspended A', syncable.length === 1 && syncable[0].id === B1.id)
  check('the admin reinstates A', (await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { action: 'reinstate' })).json?.status === 'ACTIVE')
  check('after reinstating, the owner is let in again', (await call(aOwner, 'GET', '/api/vendor/shops')).status === 200)

  check('before removal the packer is let in', (await call(aPacker, 'GET', '/api/vendor/orders')).status === 200)
  check('the owner removes the packer', (await call(aOwner, 'DELETE', `/api/vendor/team/members/${aPackerSeat.id}`)).status === 200)
  check('a removed member is refused at once', (await call(aPacker, 'GET', '/api/vendor/orders')).status === 403)
  for (const kind of KINDS) {
    const r = await print(aPacker, kind, [oA1.id], { reprint: '1' })
    check('a removed member cannot print', r.status === 403 && isPage(r) && !r.text.includes('ISO-A1-1'), `${kind}: ${r.status}`)
  }
  check('a removed member cannot mark or ask about ticked orders',
    (await mark(aPacker, [oA1.id], 'pick-list', true)).status === 403 && (await call(aPacker, 'POST', TICKED, { orderIds: [oA1.id] })).status === 403 && unmarked(await marks(oA1.id)))

  // ── 9. The admin API shows vendors but never their tokens ─────────────────
  const adminView = await call(admin, 'GET', `/api/admin/vendors/${B.id}`)
  check('the admin can open any vendor', adminView.status === 200 && adminView.json?.shops?.length === 1)
  check('the admin cannot pause a shop through another vendor\'s page', (await call(admin, 'PATCH', `/api/admin/vendors/${A.id}`, { shopId: B1.id, shopStatus: 'PAUSED' })).status === 404)

  // ══ Catalogs ═══════════════════════════════════════════════════════════════
  // Products, the price rule, the admin's shop settings, and what the public can see and order.
  const house = await one(HOUSE)
  if (!house || !house.backfilled) throw new Error('the catalog checks need the house shop (trendwave) with its products moved across: run scripts/vendor/assign-products.mjs first')
  const bala = await one(`SELECT s.id, s.listed FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug = 'balapasa' AND v.is_platform`)
  const category = await one(`SELECT c.id FROM categories c WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.is_active) ORDER BY c.slug LIMIT 1`)
  if (!category) throw new Error('this database has no category with an active product to put the ISO products in')
  const nepalDay = at => new Date(at + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10)
  const today = nepalDay(Date.now()), yesterday = nepalDay(Date.now() - 86_400_000)
  const pub = path => call(null, 'GET', path)
  const asPlatform = { Cookie: `vendor-id=${house.vendor_id}` }
  const adminPatch = (who, vendorId, body) => call(who, 'PATCH', `/api/admin/vendors/${vendorId}`, body)
  const shopRow = async id => JSON.stringify(await one(
    `SELECT name, status::text AS status, listed, catalog_sync, tier::text AS tier, daily_order_limit, featured, price_percent FROM shops WHERE id = $1`, [id]))
  const live = async on => { await setLive(on); return on ? 'switch on' : 'switch off' }
  await live(false)

  const aManager = await profile('a-manager'), aPacker2 = await profile('a-packer2')
  const pManager = await profile('p-manager', { role: 'MANAGER' }) // platform staff below ADMIN
  await member(A.id, aManager.id, false, [{ shopId: A1.id, role: 'MANAGER' }])
  await member(A.id, aPacker2.id, false, [{ shopId: A1.id, role: 'PACKER' }])
  // Both vendors' shops are listed and freshly copied: only the switch keeps them from the public.
  await db.query(`UPDATE shops SET listed = true, catalog_sync = true, catalog_synced_at = now(), catalog_status = 'OK' WHERE id = ANY($1::text[])`, [[A1.id, A2.id, B1.id]])
  // Private things of B, seeded only now so the earlier sections are untouched. Any later response holding them is a leak.
  const NOTE = `ISO private note ${TAG}`, PICKUP = `ISO Pickup Lane ${TAG}`, PICKUP_PHONE = '9800000042'
  await db.query('UPDATE vendors SET notes = $2 WHERE id = $1', [B.id, NOTE])
  await db.query('UPDATE shops SET pickup_address = $2, phone = $3 WHERE id = $1', [B1.id, PICKUP, PICKUP_PHONE])
  const privateFrom = bodies.length
  await db.query('INSERT INTO shop_follows (id, user_id, shop_id, created_at) VALUES ($1, $2, $3, now())', [createId(), outsider.id, A1.id])

  // Category counts before any ISO product exists: they must not move.
  const counts = r => JSON.stringify((r.json?.categories ?? []).map(c => [c.id, c._count?.products]).sort())
  const catBefore = counts(await pub('/api/categories')), catSalesBefore = counts(await pub('/api/categories?sort=sales'))

  // The platform's own two: an inactive product of the house shop and an active one of the unlisted Bala Pasa shop.
  const supplier = await one('INSERT INTO suppliers (id, name, is_active, created_at, updated_at) VALUES ($1, $2, true, now(), now()) RETURNING id', [createId(), SUPPLIER])
  const houseOff = await product(house.id, category.id, 'House Hidden', { active: false, own: true, supplierId: supplier.id })
  const balaOn = bala && !bala.listed ? await product(bala.id, category.id, 'Bala Item', { own: true }) : null
  if (!balaOn) notes.push('this database has no unlisted balapasa shop: "a product of an unlisted platform shop is in neither the sitemap nor the feed" was not checked')
  // Staff tools count the platform's own products, so their figures are taken with those two in place.
  const pending = async type => (await call(admin, 'GET', `/api/admin/ai/bulk?type=${type}`)).json?.pending
  const noImage = async () => (await call(admin, 'GET', '/api/admin/products/no-image')).json?.count
  const staffBefore = { description: await pending('product-description'), faq: await pending('product-faq'), noImage: await noImage() }

  // The sellers' products: two per shop. One on sale and featured, one with no pictures.
  const a11 = await product(A1.id, category.id, 'A1 Lamp', { sale: 450, featured: true, supplierId: supplier.id })
  const a12 = await product(A1.id, category.id, 'A1 Hook', { price: 300 })
  const a21 = await product(A2.id, category.id, 'A2 Box')
  const a22 = await product(A2.id, category.id, 'A2 Mat', { images: [] })
  const b11 = await product(B1.id, category.id, 'B1 Bottle', { sale: 400, featured: true })
  const b12 = await product(B1.id, category.id, 'B1 Towel')
  const sellers = [a11, a12, a21, a22, b11, b12], sellerIds = sellers.map(p => p.id)
  const hiddenOwn = [houseOff, balaOn].filter(Boolean)
  await db.query('INSERT INTO wishlist_items (id, user_id, product_id, created_at) VALUES ($1, $2, $3, now())', [createId(), outsider.id, a11.id])
  // Every column of the sellers' products in one figure: "nothing changed" means this did not.
  // All but the stored ranking score: that one is the platform's, and an admin's change to any shop works it out again.
  const sums = async () => JSON.stringify(await q(`SELECT p.id, md5((to_jsonb(p) - 'rank_score')::text) AS sum FROM products p WHERE p.id = ANY($1::text[]) ORDER BY p.id`, [sellerIds]))
  const sumsBefore = await sums()
  /** Whether a response names any of these products: by id, by slug or by name. */
  const shows = (r, list) => list.some(p => [p.id, p.slug, p.name].some(mark => r.text.includes(mark)))
  const inList = (r, p) => (r.json?.products ?? []).some(x => x.id === p.id)
  const short = path => (path.length > 60 ? `${path.slice(0, 34)}...` : path)

  // ── 10. A vendor's products are read by that vendor's people only ─────────
  const shopsOf = r => (r.json?.products ?? []).map(p => p.shopId)
  const aProducts = await call(aOwner, 'GET', '/api/vendor/products')
  check('owner of A lists exactly A\'s products',
    aProducts.status === 200 && aProducts.json.total === 4 && shopsOf(aProducts).length === 4 && shopsOf(aProducts).every(id => [A1.id, A2.id].includes(id)) && !shows(aProducts, [b11, b12]), `${aProducts.status} ${aProducts.json?.total}`)
  const productsViaB = await call(aOwner, 'GET', `/api/vendor/products?shopId=${B1.id}`)
  check('owner of A filtering products by B\'s shop gets nothing at all', productsViaB.status === 200 && productsViaB.json.total === 0 && productsViaB.json.products.length === 0, `${productsViaB.status} ${productsViaB.json?.total}`)
  const productsViaSearch = await call(aOwner, 'GET', '/api/vendor/products?q=B1')
  check('owner of A searching for B\'s product gets nothing', productsViaSearch.status === 200 && productsViaSearch.json.total === 0)
  const mProducts = await call(aManager, 'GET', '/api/vendor/products')
  check('manager of A1 sees A1\'s products and not A2\'s', mProducts.status === 200 && mProducts.json.total === 2 && shopsOf(mProducts).every(id => id === A1.id) && !shows(mProducts, [a21, a22]), `${mProducts.status} ${mProducts.json?.total}`)
  const mOther = await call(aManager, 'GET', `/api/vendor/products?shopId=${A2.id}`)
  check('manager of A1 filtering by A2 gets nothing', mOther.status === 200 && mOther.json.total === 0)
  check('a packer cannot read products', (await call(aPacker2, 'GET', '/api/vendor/products')).status === 403)
  check('a customer with no vendor cannot read products', (await call(outsider, 'GET', '/api/vendor/products')).status === 403)

  // ── 11. The price rule is the owner's, and never the house shop's ─────────
  const rule = (who, shopId, percent, headers) => call(who, 'PATCH', `/api/vendor/shops/${shopId}/price-rule`, { percent }, headers)
  const percentOf = async id => (await one('SELECT price_percent FROM shops WHERE id = $1', [id])).price_percent
  const ownRule = await rule(aOwner, A1.id, -5)
  check('owner of A sets the price rule of their shop', ownRule.status === 200 && (await percentOf(A1.id)) === -5, `${ownRule.status} ${ownRule.text.slice(0, 80)}`)
  check('a manager cannot set the price rule', refused(await rule(aManager, A1.id, 20)) && (await percentOf(A1.id)) === -5)
  check('owner of A cannot set the price rule of B\'s shop', refused(await rule(aOwner, B1.id, 20)) && (await percentOf(B1.id)) === 0)
  for (const bad of [500, 'x']) {
    const r = await rule(aOwner, A1.id, bad)
    check('a price rule out of range or not a number is refused', r.status === 400 && (await percentOf(A1.id)) === -5, `${JSON.stringify(bad)}: ${r.status}`)
  }
  const housePercent = await percentOf(house.id)
  const houseRule = await rule(admin, house.id, 10, asPlatform)
  check('the house shop takes no price rule', houseRule.status === 400 && /managed in Settings/.test(houseRule.json?.error ?? '') && (await percentOf(house.id)) === housePercent, `${houseRule.status} ${houseRule.text.slice(0, 80)}`)

  // ── 11b. One product's price is its seller's owner's; the rule's new body is held the same ──
  // Two products made for this section alone and removed at its end, so the counts and sums around it stand.
  const priced = await product(A1.id, category.id, 'A1 Priced', { price: 300 })
  const follower = await product(A2.id, category.id, 'A2 Follower', { price: 500 })
  await db.query('UPDATE products SET daraz_price = 500 WHERE id = $1', [follower.id])
  const priceOf = (who, id, headers) => call(who, 'GET', `/api/vendor/products/${id}/price`, undefined, headers)
  const setPrice = (who, id, body, headers) => call(who, 'PUT', `/api/vendor/products/${id}/price`, body, headers)
  const ruleBody = (who, shopId, body, headers) => call(who, 'PATCH', `/api/vendor/shops/${shopId}/price-rule`, body, headers)
  const priceRow = async id => JSON.stringify(await one('SELECT price, sale_price, price_rule, price_rule_value, price_rule_at FROM products WHERE id = $1', [id]))
  const ruleRow = async id => JSON.stringify(await one('SELECT price_rule, price_percent, price_amount FROM shops WHERE id = $1', [id]))
  const historyOf = async id => (await q('SELECT source, shop_id, new_price FROM price_history WHERE product_id = $1 ORDER BY created_at', [id]))
  const typed = { mode: 'MANUAL', price: 275 }

  const ownRead = await priceOf(aOwner, priced.id)
  check('owner of A reads the price of their own product, with their shop\'s rule',
    ownRead.status === 200 && ownRead.json?.id === priced.id && ownRead.json.shopRule?.mode === 'PERCENT' && ownRead.json.shopRule.value === -5 && ownRead.json.rule?.mode === 'DEFAULT',
    `${ownRead.status} ${ownRead.text.slice(0, 80)}`)
  const b12Before = await priceRow(b12.id), pricedBefore = await priceRow(priced.id)
  for (const [name, who, id] of [['owner of A on B\'s product', aOwner, b12.id], ['a manager of A1 on A1\'s product', aManager, priced.id], ['a packer', aPacker2, priced.id], ['a customer with no vendor', outsider, priced.id]]) {
    const read = await priceOf(who, id), write = await setPrice(who, id, typed)
    check(`${name} cannot read or set a product's price`, refused(read) && refused(write) && !read.text.includes('shopRule'), `${read.status} then ${write.status}`)
  }
  check('nobody refused changed a product\'s price or rule', (await priceRow(b12.id)) === b12Before && (await priceRow(priced.id)) === pricedBefore)
  const houseDaraz = await one(`SELECT id FROM products WHERE shop_id = $1 AND sku ~ '^DZ-[0-9]+$' ORDER BY id LIMIT 1`, [house.id])
  if (houseDaraz) {
    const houseBefore = await priceRow(houseDaraz.id)
    const read = await priceOf(admin, houseDaraz.id, asPlatform), write = await setPrice(admin, houseDaraz.id, typed, asPlatform)
    check('the platform vendor cannot read or set a product price through the seller route', read.status === 404 && write.status === 404 && (await priceRow(houseDaraz.id)) === houseBefore, `${read.status} then ${write.status}`)
  } else notes.push('this database has no Daraz product in the house shop: "the platform vendor cannot set a product price through the seller route" was not checked')
  for (const bad of [{ mode: 'PERCENT', value: 500 }, { mode: 'MANUAL', price: '12.5' }, { mode: 'NOPE' }, {}]) {
    const r = await setPrice(aOwner, priced.id, bad)
    check('a product price that cannot be read is refused and writes nothing', r.status === 400 && (await priceRow(priced.id)) === pricedBefore, `${JSON.stringify(bad)}: ${r.status}`)
  }
  const ownSet = await setPrice(aOwner, priced.id, typed)
  const pricedRow = await one('SELECT price, price_rule, price_rule_at FROM products WHERE id = $1', [priced.id])
  const pricedHistory = await historyOf(priced.id)
  check('owner of A sets a price of their own on their product',
    ownSet.status === 200 && ownSet.json?.applied === true && ownSet.json.rule?.mode === 'MANUAL' && pricedRow.price === 275 && pricedRow.price_rule === 'MANUAL' && pricedRow.price_rule_at !== null
    && pricedHistory.length === 1 && pricedHistory[0].source === 'seller-price' && pricedHistory[0].shop_id === A1.id, `${ownSet.status} ${ownSet.text.slice(0, 80)}`)

  // The rule's new body: rupees below Daraz, applied at once to the products that follow it and have a Daraz price.
  const a2Rule = await ruleBody(aOwner, A2.id, { mode: 'PERCENT', value: -10 })
  const followerHistory = await historyOf(follower.id)
  check('owner of A sets a rule with the new body, and it reprices the follower from its stored Daraz price',
    a2Rule.status === 200 && a2Rule.json?.repriced?.total === 1 && a2Rule.json.repriced.changes === 1 && (await ruleRow(A2.id)) === JSON.stringify({ price_rule: 'PERCENT', price_percent: -10, price_amount: null })
    && (await one('SELECT price FROM products WHERE id = $1', [follower.id])).price === 450 && followerHistory.length === 1 && followerHistory[0].source === 'margin-rule' && followerHistory[0].shop_id === A2.id,
    `${a2Rule.status} ${a2Rule.text.slice(0, 80)}`)
  const a1Amount = await ruleBody(aOwner, A1.id, { mode: 'AMOUNT', value: -10 })
  check('a rule in rupees is stored as rupees, and leaves the product its seller priced alone',
    a1Amount.status === 200 && (await ruleRow(A1.id)) === JSON.stringify({ price_rule: 'AMOUNT', price_percent: 0, price_amount: -10 }) && (await one('SELECT price FROM products WHERE id = $1', [priced.id])).price === 275, `${a1Amount.status}`)
  const a1Rule = await ruleRow(A1.id), b1Rule = await ruleRow(B1.id)
  for (const [name, who, shopId] of [['a manager', aManager, A1.id], ['a packer', aPacker2, A1.id], ['owner of A on B\'s shop', aOwner, B1.id], ['a customer with no vendor', outsider, A1.id]]) {
    check(`${name} cannot set a rule with the new body`, refused(await ruleBody(who, shopId, { mode: 'SAME' })) && (await ruleRow(A1.id)) === a1Rule && (await ruleRow(B1.id)) === b1Rule)
  }
  for (const bad of [{ mode: 'PERCENT', value: 500 }, { mode: 'AMOUNT', value: 1.5 }, { mode: 'MANUAL' }, { mode: 'DEFAULT' }]) {
    const r = await ruleBody(aOwner, A1.id, bad)
    check('a rule body that cannot be read is refused', r.status === 400 && (await ruleRow(A1.id)) === a1Rule, `${JSON.stringify(bad)}: ${r.status}`)
  }
  const houseRuleRow = await ruleRow(house.id)
  const houseBody = await ruleBody(admin, house.id, { mode: 'PERCENT', value: 10 }, asPlatform)
  check('the house shop takes no rule with the new body either', houseBody.status === 400 && (await ruleRow(house.id)) === houseRuleRow, `${houseBody.status}`)
  if (bala) {
    const balaRuleRow = await ruleRow(bala.id)
    const balaBody = await ruleBody(admin, bala.id, { mode: 'PERCENT', value: 10 }, asPlatform)
    check('no other shop of the platform vendor takes a rule', balaBody.status === 400 && /platform/.test(balaBody.json?.error ?? '') && (await ruleRow(bala.id)) === balaRuleRow, `${balaBody.status} ${balaBody.text.slice(0, 80)}`)
  } else notes.push('this database has no balapasa shop: "no other shop of the platform vendor takes a rule" was not checked')

  // A banned shop is looked at, never changed. The ban is put on the check's own shop and taken off again.
  await db.query('UPDATE shops SET banned_at = now() WHERE id = $1', [A2.id])
  try {
    const followerBefore = await priceRow(follower.id), a2Before = await ruleRow(A2.id)
    const bannedPrice = await setPrice(aOwner, follower.id, typed), bannedRule = await ruleBody(aOwner, A2.id, { mode: 'SAME' })
    check('a banned shop\'s product price and rule cannot be changed', bannedPrice.status === 403 && bannedRule.status === 403 && (await priceRow(follower.id)) === followerBefore && (await ruleRow(A2.id)) === a2Before, `${bannedPrice.status} then ${bannedRule.status}`)
  } finally {
    await db.query('UPDATE shops SET banned_at = NULL WHERE id = $1', [A2.id])
  }

  // Put back: the two products go, and both shops return to the rules the checks around this section expect.
  await db.query('DELETE FROM price_history WHERE product_id = ANY($1::text[])', [[priced.id, follower.id]])
  await db.query('DELETE FROM products WHERE id = ANY($1::text[])', [[priced.id, follower.id]])
  await db.query('UPDATE shops SET price_rule = NULL, price_percent = 0, price_amount = NULL WHERE id = $1', [A2.id])
  await db.query('UPDATE shops SET price_rule = NULL, price_percent = -5, price_amount = NULL WHERE id = $1', [A1.id])
  check('the price checks left A\'s shops as they found them', (await percentOf(A1.id)) === -5 && (await percentOf(A2.id)) === 0 && (await q('SELECT 1 FROM products WHERE shop_id = ANY($1::text[])', [[A1.id, A2.id]])).length === 4)

  const a1Catalog = await shopRow(A1.id)
  const smuggled = await call(aOwner, 'PATCH', `/api/vendor/shops/${A1.id}`, { pricePercent: 50, listed: false, tier: 'TOP', dailyOrderLimit: 9999, featured: true, catalogSync: false })
  check('the shop details route writes none of the catalog settings', smuggled.status === 200 && (await shopRow(A1.id)) === a1Catalog, `${smuggled.status}`)

  // ── 12. A shop's place on the storefront is the admin's alone ─────────────
  const productsOf = async shopId => Number((await one('SELECT count(*)::int AS n FROM products WHERE shop_id = $1', [shopId])).n)
  for (const [name, who] of [['owner of A', aOwner], ['a platform manager', pManager]]) {
    const changed = await adminPatch(who, A.id, { shopId: A1.id, catalog: { listed: false, tier: 'TOP', dailyOrderLimit: null, featured: true, catalogSync: false } })
    check(`${name} cannot change a shop's place on the storefront`, refused(changed) && (await shopRow(A1.id)) === a1Catalog, `${changed.status}`)
    const deleted = await adminPatch(who, A.id, { shopId: A1.id, deleteCatalog: true, confirm: A1.name })
    check(`${name} cannot delete a shop's catalog`, refused(deleted) && (await productsOf(A1.id)) === 2, `${deleted.status}`)
  }
  // The storefront layout is published only through the theme route, which asks first: the
  // generic settings writer refuses the theme key for staff of every rank and writes nothing.
  const themeBefore = await setting('THEME_JSON')
  const marketTheme = JSON.stringify({ published: { preset: 'aurora', shell: 'marketplace' }, draft: null })
  for (const [name, who] of [['a platform manager', pManager], ['the admin', admin]]) {
    const posted = await call(who, 'POST', '/api/admin/settings', { THEME_JSON: marketTheme })
    const themeAfter = await setting('THEME_JSON')
    check(`${name} cannot publish a theme through the settings writer`, posted.status === 400 && themeAfter === themeBefore, `${posted.status} ${posted.text.slice(0, 80)}`)
    // A failed refusal must not leave this database's storefront on another layout.
    if (themeAfter !== themeBefore) {
      if (themeBefore === null) await db.query('DELETE FROM app_settings WHERE key = $1', ['THEME_JSON'])
      else await putSetting('THEME_JSON', themeBefore)
    }
  }
  const notRemoved = await adminPatch(admin, A.id, { shopId: A1.id, deleteCatalog: true, confirm: A1.name })
  check('the admin cannot delete the catalog of a shop that was not removed', notRemoved.status === 400 && (await productsOf(A1.id)) === 2 && (await sums()) === sumsBefore, `${notRemoved.status}`)

  // ── 13. The platform's own shop is protected from its own admin ───────────
  // Never a confirmed unlist or limit: both answers below are the refusal.
  const houseBefore = await shopRow(house.id)
  if (house.listed) {
    const unlist = await adminPatch(admin, house.vendor_id, { shopId: house.id, catalog: { listed: false } })
    check('unlisting the house shop asks for its name and writes nothing',
      unlist.status === 409 && unlist.json?.confirm === 'unlist' && (await shopRow(house.id)) === houseBefore && (await pub('/api/products?limit=1')).json?.total > 0, `${unlist.status} ${unlist.text.slice(0, 80)}`)
  } else notes.push('the house shop is not listed on this database: "unlisting it asks for its name" was not checked')
  const limited = await adminPatch(admin, house.vendor_id, { shopId: house.id, catalog: { dailyOrderLimit: 5 } })
  check('a daily limit on the house shop asks for its name and writes nothing', limited.status === 409 && limited.json?.confirm === 'limit' && (await shopRow(house.id)) === houseBefore, `${limited.status} ${limited.text.slice(0, 80)}`)
  const otherTier = house.tier === 'NEW' ? 'RISING' : 'NEW'
  const tiered = await adminPatch(admin, house.vendor_id, { shopId: house.id, catalog: { tier: otherTier } })
  const houseTiered = await one('SELECT tier::text AS tier, daily_order_limit FROM shops WHERE id = $1', [house.id])
  check('changing the house shop\'s tier does not give it a limit', tiered.status === 200 && houseTiered.tier === otherTier && houseTiered.daily_order_limit === house.daily_order_limit, `${tiered.status} ${JSON.stringify(houseTiered)}`)
  const tierBack = await adminPatch(admin, house.vendor_id, { shopId: house.id, catalog: { tier: house.tier } })
  check('the house shop is as it was', tierBack.status === 200 && (await shopRow(house.id)) === houseBefore, `${tierBack.status}`)

  // ── 14. Staff tools leave sellers' products alone ─────────────────────────
  const bulk = await call(admin, 'POST', '/api/admin/products/bulk-delete', { ids: sellerIds })
  check('the bulk delete skips sellers\' products', bulk.status === 200 && bulk.json?.deleted === 0 && (await sums()) === sumsBefore, `${bulk.status} ${bulk.text.slice(0, 80)}`)
  check('"products without pictures" does not count a seller\'s', typeof staffBefore.noImage === 'number' && (await noImage()) === staffBefore.noImage, `${staffBefore.noImage}`)
  if (staffBefore.noImage === 0) {
    const emptied = await call(admin, 'DELETE', '/api/admin/products/no-image')
    check('deleting "products without pictures" leaves a seller\'s', emptied.status === 200 && emptied.json?.deleted === 0 && (await sums()) === sumsBefore, `${emptied.status}`)
  } else {
    // Pressing it here would delete the platform's own picture-less products on this database.
    notes.push(`deleting "products without pictures" was not tried: this database has ${staffBefore.noImage} of its own, and they would be deleted`)
  }
  for (const [path, body] of [
    ['/api/admin/ai/product-rewrite', { productId: a11.id }], ['/api/admin/ai/product-faq', { productId: a11.id }],
    ['/api/admin/inventory/adjust', { productId: a11.id, type: 'PURCHASE', quantity: 5 }],
  ]) {
    const r = await call(admin, 'POST', path, body)
    check(`a seller's product is refused by ${path}`, r.status === 409 && (await sums()) === sumsBefore, `${r.status}`)
  }
  check('the AI bulk writer does not count sellers\' products',
    typeof staffBefore.description === 'number' && (await pending('product-description')) === staffBefore.description && (await pending('product-faq')) === staffBefore.faq, `${staffBefore.description} ${staffBefore.faq}`)
  // The export is a workbook, so it is opened rather than searched as text. It is not kept: it holds cost prices.
  const sheet = await fetch(`${BASE}/api/admin/products/export`, { headers: { Authorization: `Bearer ${await tokenFor(admin)}` } })
  const xlsx = await import('xlsx')
  const XLSX = xlsx.read ? xlsx : xlsx.default
  const exported = sheet.status === 200 ? XLSX.utils.sheet_to_json(XLSX.read(Buffer.from(await sheet.arrayBuffer()), { type: 'buffer' }).Sheets.Products) : null
  check('the export holds no seller\'s product',
    exported !== null && exported.length > 0 && !exported.some(row => String(row.SKU ?? '').startsWith(`DZ-${ISO_SKU}`) || sellers.some(p => p.name === row.Name || p.slug === row.Slug)), `${sheet.status} ${exported?.length ?? ''}`)

  // ── 15. Listings not live: nothing of a seller's is reachable ─────────────
  const everyIso = [...sellers, ...hiddenOwn]
  const BROWSE = [
    '/api/products?limit=200&sort=newest', '/api/products?search=ISO', `/api/products?slugs=${sellers.map(p => p.slug).join(',')}`, `/api/products?ids=${sellerIds.join(',')}`,
    '/api/products?featured=true', '/api/products?flash=true', '/api/products/trending', '/api/categories', '/api/categories?sort=sales', '/api/deals',
    '/api/promotions?limit=50', '/api/facebook/catalog', '/sitemap.xml', '/products?search=ISO', '/',
  ]
  for (const path of BROWSE) {
    const r = await pub(path)
    check(`switch off: ${short(path)} holds nothing of a seller's`, r.status === 200 && r.text.length > 0 && !shows(r, everyIso), `${r.status}`)
  }
  check('switch off: category counts are what they were without the ISO products',
    counts(await pub('/api/categories')) === catBefore && counts(await pub('/api/categories?sort=sales')) === catSalesBefore && catBefore !== '[]')
  // A "not found" page repeats the address it was asked for, id or slug included: the name is what must not come back.
  for (const path of [`/api/products/${a11.id}`, `/api/products/slug/${a11.slug}`, `/products/${a11.slug}`, `/api/reviews?productId=${a11.id}`, `/api/products/${a11.id}/questions`]) {
    const r = await pub(path)
    check(`switch off: a seller's product is not found at ${path.replace(a11.id, '<id>').replace(a11.slug, '<slug>')}`, r.status === 404 && !r.text.includes(a11.name), `${r.status}`)
  }
  const viewed = await call(null, 'POST', `/api/products/${a11.id}/view`)
  check('switch off: a view of a seller\'s product is not found and not counted', viewed.status === 404 && (await sums()) === sumsBefore, `${viewed.status}`)
  const flagsOff = await call(null, 'POST', '/api/products/cart-flags', { ids: [a11.id] })
  check('switch off: the cart is told a seller\'s product does not exist',
    flagsOff.status === 200 && flagsOff.json?.validity?.[a11.id]?.active === false && flagsOff.json.validity[a11.id].name === '' && !flagsOff.text.includes(a11.name) && !flagsOff.text.includes(a11.slug), `${flagsOff.text.slice(0, 120)}`)
  const wishOff = await call(outsider, 'GET', '/api/wishlist')
  check('switch off: a saved seller\'s product is not on the wishlist', wishOff.status === 200 && Array.isArray(wishOff.json?.wishlist) && !shows(wishOff, [a11]), `${wishOff.status}`)

  // ── 16. Sitemap and feed ──────────────────────────────────────────────────
  // (With the switch off both were among the addresses above, with the two hidden products of the platform.)
  await live(true)
  const mapOn = await pub('/sitemap.xml'), feedOn = await pub('/api/facebook/catalog')
  check('switch on: an inactive product of the house shop and one of an unlisted platform shop are in neither the sitemap nor the feed',
    mapOn.status === 200 && feedOn.status === 200 && !shows(mapOn, hiddenOwn) && !shows(feedOn, hiddenOwn))
  check('switch on: a seller\'s product is in the sitemap and not in the feed, because it cannot be ordered',
    mapOn.text.includes(a11.slug) && mapOn.text.includes(b12.slug) && !shows(feedOn, sellers))
  await live(false)

  // ── 17. Legacy mode: the store before its products were moved across ──────
  const real = await one(`SELECT id, slug FROM products WHERE is_active AND shop_id = $1 AND slug NOT LIKE '${TAG}-%' ORDER BY created_at, id LIMIT 1`, [house.id])
  await db.query('UPDATE shops SET catalog_backfilled_at = NULL, listed = false WHERE id = $1', [house.id])
  try {
    check('legacy mode: the store still lists its products', (await pub('/api/products?limit=1')).json?.total > 0)
    if (real) {
      const page = await pub(`/products/${real.slug}`)
      const flags = await call(null, 'POST', '/api/products/cart-flags', { ids: [real.id] })
      check('legacy mode: a platform product opens and can be put in the cart', page.status === 200 && flags.json?.validity?.[real.id]?.active === true, `${page.status} ${JSON.stringify(flags.json?.validity?.[real.id] ?? null).slice(0, 80)}`)
    } else notes.push('the house shop has no active product on this database: "a platform product opens in legacy mode" was not checked')
    await live(true)
    const legacySearch = await pub('/api/products?search=ISO&limit=200'), legacyNewest = await pub('/api/products?limit=200&sort=newest')
    check('legacy mode, switch on: sellers\' products are still in no list',
      legacySearch.status === 200 && legacyNewest.status === 200 && legacyNewest.json?.total > 0 && !shows(legacySearch, everyIso) && !shows(legacyNewest, everyIso))
    check('legacy mode, switch on: a seller\'s product is still not found', (await pub(`/api/products/${a11.id}`)).status === 404 && (await pub(`/products/${a11.slug}`)).status === 404)
  } finally {
    await db.query('UPDATE shops SET catalog_backfilled_at = $2::timestamp, listed = $3 WHERE id = $1', [house.id, house.backfilled, house.listed])
    await live(false)
  }
  check('the house shop is as it was', (await shopRow(house.id)) === houseBefore && (await one(HOUSE)).backfilled === house.backfilled)

  // ── 18. A seller's product can never be ordered ───────────────────────────
  // From here the check places orders. First the settings that would send a message are set aside.
  const noOrders = await quietOrders()
  check('test orders can be placed without anything sending a message', noOrders === null, noOrders ?? '')
  const placeOrder = (p, phone) => call(null, 'POST', '/api/orders', {
    items: [{ id: p.id, quantity: 1, price: p.price }], subtotal: p.price, deliveryCharge: 150, paymentMethod: 'COD',
    shippingOption: 'Standard', name: GUEST, phone, address: 'ISO check street', city: 'Kathmandu',
  })
  const guestOrders = async () => Number((await one('SELECT count(*)::int AS n FROM orders WHERE name = $1', [GUEST])).n)
  const stockOf = async id => (await one('SELECT stock FROM products WHERE id = $1', [id])).stock
  for (const on of [false, true]) {
    const mode = await live(on)
    if (noOrders !== null) continue
    const r = await placeOrder(a12, '9800000011')
    check(`${mode}: a seller's product cannot be ordered`, r.status === 409 && (await guestOrders()) === 0 && (await stockOf(a12.id)) === a12.stock, `${r.status} ${r.text.slice(0, 80)}`)
  }
  const flagsOn = await call(null, 'POST', '/api/products/cart-flags', { ids: [a12.id] })
  const flagOn = flagsOn.json?.validity?.[a12.id]
  check('switch on: the cart is told ordering from the seller\'s shop has not opened', flagOn?.active === false && flagOn.reason === 'not-open' && flagOn.shopName === A1.name, JSON.stringify(flagOn ?? null))

  // ── 19. Listings live: listed, and gone the moment they are not ───────────
  const search = () => pub('/api/products?search=ISO&limit=200')
  let found = await search()
  check('switch on: sellers\' products are found', found.status === 200 && sellers.every(p => inList(found, p)) && !hiddenOwn.some(p => inList(found, p)), sellers.filter(p => !inList(found, p)).map(p => p.name).join(', '))
  const detail = await pub(`/api/products/${a11.id}`)
  check('switch on: a seller\'s product opens with its variants and options', detail.status === 200 && Array.isArray(detail.json?.variants) && Array.isArray(detail.json?.options) && detail.json.takingOrders === false, `${detail.status}`)
  await db.query('UPDATE shops SET listed = false WHERE id = $1', [A1.id])
  found = await search()
  check('an unlisted shop\'s products are gone on the next request, and the others stay',
    !inList(found, a11) && !inList(found, a12) && inList(found, a21) && inList(found, b11) && (await pub(`/api/products/${a11.id}`)).status === 404)
  await db.query('UPDATE shops SET listed = true WHERE id = $1', [A1.id])
  await db.query(`UPDATE vendors SET status = 'SUSPENDED' WHERE id = $1`, [B.id])
  found = await search()
  check('a suspended vendor\'s products are gone on the next request, and the others stay',
    !inList(found, b11) && !inList(found, b12) && inList(found, a11) && (await pub(`/api/products/${b11.id}`)).status === 404)
  await db.query(`UPDATE vendors SET status = 'ACTIVE' WHERE id = $1`, [B.id])

  // ── 20. The daily limit ───────────────────────────────────────────────────
  const dayRow = (shopId, n, day = today) => db.query(
    'INSERT INTO shop_day_orders (shop_id, order_id, day, buyer_key, counted, created_at) VALUES ($1, $2, $3, NULL, true, now())', [shopId, `${TAG}-day-${n}`, day])
  const flagOf = async p => (await call(null, 'POST', '/api/products/cart-flags', { ids: [p.id] })).json?.validity?.[p.id] ?? null
  const LISTS = ['/api/products?limit=200&sort=newest', '/api/products?search=ISO&limit=200', '/api/products?featured=true', '/api/products?flash=true', '/api/products/trending', '/api/promotions?limit=50']
  const open = []
  for (const path of LISTS) if (shows(await pub(path), [a11])) open.push(path)
  check('switch on: an open shop\'s product is in the browsing lists', ['sort=newest', 'search=ISO', 'featured=true', 'flash=true'].every(mark => open.some(path => path.includes(mark))), open.join(' '))
  await db.query('UPDATE shops SET daily_order_limit = 2 WHERE id = $1', [A1.id])
  await dayRow(A1.id, 1); await dayRow(A1.id, 2)
  for (const path of LISTS) {
    const r = await pub(path)
    check(`a shop at its daily limit leaves ${path}`, r.status === 200 && !shows(r, [a11, a12]) && (path.includes('promotions') || path.includes('trending') || shows(r, [b11])), `${r.status}`)
  }
  const atLimit = await pub(`/api/products/${a11.id}`)
  check('a product of a shop at its limit still opens, not taking orders', atLimit.status === 200 && atLimit.json?.takingOrders === false, `${atLimit.status}`)
  const savedAtLimit = (await call(outsider, 'GET', '/api/wishlist')).json?.wishlist?.find(p => p.id === a11.id)
  const heldAtLimit = (await pub(`/api/products?slugs=${a11.slug}`)).json?.products?.find(p => p.id === a11.id)
  check('a product of a shop at its limit stays on the wishlist and in a lookup by slug, not taking orders',
    savedAtLimit?.takingOrders === false && heldAtLimit?.takingOrders === false, `${JSON.stringify(savedAtLimit?.takingOrders)} ${JSON.stringify(heldAtLimit?.takingOrders)}`)
  // A seller's shop cannot be ordered from at all yet, and that is the reason the cart is given, limit or not.
  const sellerAtLimit = await flagOf(a11)
  check('the cart cannot order from a seller\'s shop at its limit', sellerAtLimit?.active === false && sellerAtLimit.reason === 'not-open' && sellerAtLimit.name === a11.name, JSON.stringify(sellerAtLimit))
  await db.query('UPDATE shop_day_orders SET day = $2 WHERE shop_id = $1', [A1.id, yesterday])
  found = await search()
  check('yesterday\'s orders do not count: the shop is back in the lists', inList(found, a11) && inList(found, a12))
  await db.query('DELETE FROM shop_day_orders WHERE shop_id = $1', [A1.id])
  await db.query('UPDATE shops SET daily_order_limit = 10 WHERE id = $1', [A1.id])

  // The house shop's own limit: not applied while the switch is off, applied when it is on.
  const houseItem = await product(house.id, category.id, 'House Item', { own: true, stock: 50 })
  await live(false)
  const totalFree = (await pub('/api/products?limit=1')).json?.total
  await db.query('UPDATE shops SET daily_order_limit = 1 WHERE id = $1', [house.id])
  await dayRow(house.id, 'house')
  try {
    const limitedOff = await pub('/api/products?limit=1')
    check('switch off: a limit on the house shop changes no list', totalFree > 0 && limitedOff.json?.total === totalFree && (await flagOf(houseItem))?.active === true, `${totalFree} ${limitedOff.json?.total}`)
    if (noOrders === null) {
      const ordered = await placeOrder(houseItem, '9800000012')
      check('switch off: a limit on the house shop refuses no order', ordered.status === 201 && typeof ordered.json?.orderId === 'string', `${ordered.status} ${ordered.text.slice(0, 80)}`)
    }
    await live(true)
    const closedList = await pub('/api/products?limit=200&sort=newest')
    const ofHouse = await q('SELECT id FROM products WHERE id = ANY($1::text[]) AND (shop_id = $2 OR shop_id IS NULL)', [(closedList.json?.products ?? []).map(p => p.id), house.id])
    check('switch on: the house shop at its limit leaves the lists',
      closedList.status === 200 && closedList.json.products.length > 0 && sellers.every(p => inList(closedList, p)) && ofHouse.length === 0, `${closedList.json?.total} listed, ${ofHouse.length} of the house shop`)
    const houseClosed = await flagOf(houseItem), houseDetail = await pub(`/api/products/${houseItem.id}`)
    check('switch on: the cart is told the house shop is closed for the day, and its product still opens',
      houseClosed?.active === false && houseClosed.reason === 'closed' && houseClosed.shopName === house.name && houseDetail.status === 200 && houseDetail.json?.takingOrders === false, JSON.stringify(houseClosed))
    if (noOrders === null) {
      const before = await guestOrders()
      const closedOrder = await placeOrder(houseItem, '9800000012')
      check('switch on: the house shop at its limit takes no order', closedOrder.status === 409 && (await guestOrders()) === before, `${closedOrder.status}`)
    }
  } finally {
    await db.query('UPDATE shops SET daily_order_limit = $2 WHERE id = $1', [house.id, house.daily_order_limit])
    await db.query(`DELETE FROM shop_day_orders WHERE shop_id = $1 AND order_id LIKE '${TAG}-%'`, [house.id])
  }

  // ── 21. Stale catalogs (the switch is on) ─────────────────────────────────
  for (const [what, value] of [['4 days old', `now() - interval '4 days'`], ['missing', 'NULL']]) {
    await db.query(`UPDATE shops SET catalog_synced_at = ${value} WHERE id = $1`, [A1.id])
    found = await search()
    const stale = await pub(`/api/products/${a11.id}`)
    check(`a seller's shop whose last copy is ${what} leaves the lists and still opens, not taking orders`,
      !inList(found, a11) && !inList(found, a12) && inList(found, b11) && stale.status === 200 && stale.json?.takingOrders === false, `${stale.status}`)
  }
  await db.query('UPDATE shops SET catalog_synced_at = now() WHERE id = $1', [A1.id])
  found = await search()
  check('a seller\'s shop copied just now is back in the lists', inList(found, a11) && inList(found, a12))
  await db.query('UPDATE shops SET catalog_synced_at = NULL WHERE id = $1', [house.id])
  found = await search()
  check('the house shop is never stale', inList(found, houseItem) && (await flagOf(houseItem))?.active === true)
  await db.query('UPDATE shops SET catalog_synced_at = $2::timestamp WHERE id = $1', [house.id, house.synced])
  await live(false)

  // ── 22. The day counter follows the order ─────────────────────────────────
  if (noOrders === null) {
    const dayRows = ids => q('SELECT order_id, day, counted, buyer_key FROM shop_day_orders WHERE shop_id = $1 AND order_id = ANY($2::text[]) ORDER BY created_at, order_id', [house.id, ids])
    const counting = async () => Number((await one('SELECT count(*)::int AS n FROM shop_day_orders WHERE shop_id = $1 AND day = $2 AND counted', [house.id, today])).n)
    const setStatus = (id, status) => call(admin, 'PATCH', `/api/admin/orders/${id}`, { status })
    const base = await counting()
    const first = (await placeOrder(houseItem, '9800000013')).json?.orderId
    check('an order that is only placed is not counted', typeof first === 'string' && (await dayRows([first])).length === 0)
    const confirmed = await setStatus(first, 'CONFIRMED')
    await setStatus(first, 'CONFIRMED')
    const once = await dayRows([first])
    check('confirming an order twice leaves one row', confirmed.status === 200 && once.length === 1 && once[0].day === today && once[0].counted === true && (await counting()) === base + 1, `${confirmed.status} ${JSON.stringify(once)}`)
    const cancelled = await setStatus(first, 'CANCELLED')
    check('cancelling an order of today gives its place back', cancelled.status === 200 && (await dayRows([first])).length === 0 && (await counting()) === base, `${cancelled.status}`)
    const three = []
    for (let n = 0; n < 3; n++) {
      const id = (await placeOrder(houseItem, '98-0000 0014')).json?.orderId
      three.push(id)
      await setStatus(id, 'CONFIRMED')
    }
    const rows = await dayRows(three)
    check('a third order by one buyer on one day is stored and does not count',
      rows.length === 3 && rows.map(r => r.counted).join() === 'true,true,false' && rows.every(r => r.buyer_key === 'phone:9800000014') && (await counting()) === base + 2, JSON.stringify(rows.map(r => [r.counted, r.buyer_key])))
    await db.query('UPDATE shop_day_orders SET day = $2 WHERE shop_id = $1 AND order_id = $3', [house.id, yesterday, three[0]])
    const late = await setStatus(three[0], 'CANCELLED')
    const kept = await dayRows([three[0]])
    check('cancelling an order of yesterday does not rewrite yesterday', late.status === 200 && kept.length === 1 && kept[0].day === yesterday, `${late.status} ${JSON.stringify(kept)}`)
  }
  // The app writes down each message it tried to send for an order, a moment after the order.
  await new Promise(resolve => setTimeout(resolve, 1500))
  const messaged = await q(`SELECT l.type FROM notification_logs l JOIN orders o ON o.id = l.order_id WHERE o.name = $1 AND l.status = 'SENT'`, [GUEST])
  check('no test order sent a message', messaged.length === 0, messaged.map(l => l.type).join(', '))

  // ── 23. What the customer apps parse ──────────────────────────────────────
  for (const on of [false, true]) {
    const mode = await live(on)
    for (const path of ['/api/products?limit=200&sort=newest', '/api/products?search=ISO&limit=200', '/api/products?featured=true', '/api/products?flash=true', '/api/products/trending', `/api/products?ids=${sellerIds.join(',')}`]) {
      const r = await pub(path)
      const fault = Array.isArray(r.json?.products) ? r.json.products.map(p => shapeFault(p)).find(Boolean) ?? null : 'no product list'
      check(`${mode}: every product of ${short(path)} has the shape the apps parse`, r.status === 200 && fault === null, fault ?? `${r.status}`)
    }
    const held = await pub(`/api/products?slugs=${sellers.map(p => p.slug).join(',')}`)
    const wished = await call(outsider, 'GET', '/api/wishlist')
    const heldFault = (held.json?.products ?? [null]).map(p => shapeFault(p, { short: true })).find(Boolean) ?? null
    const wishedFault = (wished.json?.wishlist ?? [null]).map(p => shapeFault(p)).find(Boolean) ?? null
    check(`${mode}: a lookup by slugs and the wishlist have the shape the apps parse`,
      held.status === 200 && wished.status === 200 && (on ? held.json.products.length === sellers.length && heldFault === null && wished.json.wishlist.length === 1 && wishedFault === null : held.json.products.length === 0 && wished.json.wishlist.length === 0), heldFault ?? wishedFault ?? '')
    // The total a list announces is the number of products its pages hold, or paging stops early.
    let pages = 1, seen = 0, total = null, intact = true
    for (let n = 1; n <= pages && n <= 60; n++) {
      const r = await pub(`/api/products?limit=100&sort=newest&page=${n}`)
      if (r.status !== 200 || !Array.isArray(r.json?.products)) { intact = false; break }
      if (n === 1) { total = r.json.total; pages = r.json.totalPages }
      intact = intact && Number.isInteger(r.json.total) && Number.isInteger(r.json.totalPages) && r.json.page === n && r.json.total === total
      seen += r.json.products.length
    }
    check(`${mode}: the total of a list is the number of products on its pages`, intact && total > 0 && seen === total, `${seen} of ${total} on ${pages} pages`)
  }
  await live(false)

  // ══ The marketplace face ═══════════════════════════════════════════════════
  // Follows, store pages, the preview, ranked lists. All of it exists only while the switch is on.
  const fanX = await profile('fan-x'), fanY = await profile('fan-y'), fanZ = await profile('fan-z') // Z follows nothing
  const followRows = (userId, shopId) => q('SELECT id, created_at::text AS at FROM shop_follows WHERE user_id = $1 AND shop_id = $2', [userId, shopId])
  const follow = (who, s) => call(who, 'POST', `/api/shops/${s.slug}/follow`)
  const stateOf = (who, s) => call(who, 'GET', `/api/shops/${s.slug}/state`)
  const followed = async who => (await call(who, 'GET', '/api/follows')).json?.shops ?? null
  const followedRow = who => call(who, 'GET', '/api/follows/products')
  const slugsOf = shops => (shops ?? []).map(s => s.slug).sort().join(' ')

  // ── 24. Follows ───────────────────────────────────────────────────────────
  await live(true)
  const followSignedOut = await follow(null, A1)
  check('signed out, following a shop is refused', followSignedOut.status === 401, `${followSignedOut.status}`)
  const followOnce = await follow(fanX, A1)
  const rowOnce = await followRows(fanX.id, A1.id)
  check('switch on: a customer follows a shop', followOnce.status === 200 && followOnce.json?.following === true && rowOnce.length === 1, `${followOnce.status} ${rowOnce.length} rows`)
  // The server half of "follow after signing in": the browser may send the same follow again.
  const followTwice = await follow(fanX, A1)
  const rowTwice = await followRows(fanX.id, A1.id)
  check('following a shop a second time is success and leaves the one row', followTwice.status === 200 && followTwice.json?.following === true && rowTwice.length === 1 && rowTwice[0].id === rowOnce[0]?.id, `${followTwice.status} ${rowTwice.length} rows`)
  check('switch on: another customer follows another shop', (await follow(fanY, B1)).status === 200 && (await followRows(fanY.id, B1.id)).length === 1)
  const xFollows = await followed(fanX), yFollows = await followed(fanY), zFollows = await followed(fanZ)
  check('a customer\'s followed shops never hold a shop only another customer follows',
    slugsOf(xFollows) === A1.slug && slugsOf(yFollows) === B1.slug && Array.isArray(zFollows) && zFollows.length === 0, `X: ${slugsOf(xFollows)} | Y: ${slugsOf(yFollows)} | Z: ${slugsOf(zFollows)}`)
  check('following needs a signed-in customer to be read too', (await call(null, 'GET', '/api/follows')).status === 401)
  const a1Followers = Number((await one('SELECT count(*)::int AS n FROM shop_follows WHERE shop_id = $1', [A1.id])).n)
  const stateOut = await stateOf(null, A1), stateX = await stateOf(fanX, A1), stateY = await stateOf(fanY, A1)
  check('a shop\'s state says who is asking follows it, and to a signed-out visitor nothing about anyone',
    stateOut.status === 200 && stateOut.json?.following === null && stateX.json?.following === true && stateY.json?.following === false
    && [stateOut, stateX, stateY].every(r => r.json?.followers === a1Followers) && a1Followers >= 2, `${stateOut.status} ${JSON.stringify(stateX.json)} ${JSON.stringify(stateY.json)}`)

  // ── 25. Store pages ───────────────────────────────────────────────────────
  await db.query('UPDATE shops SET listed = false WHERE id = $1', [A2.id])
  const storeOn = await pub(`/shop/${A1.slug}`), directoryOn = await pub('/shops'), storeUnlisted = await pub(`/shop/${A2.slug}`)
  check('switch on: a listed shop\'s store page opens', storeOn.status === 200 && storeOn.text.includes(A1.name) && storeOn.text.includes(a11.slug), `${storeOn.status}`)
  check('switch on: the shops directory holds the listed shops and not an unlisted one',
    directoryOn.status === 200 && directoryOn.text.includes(`/shop/${A1.slug}`) && directoryOn.text.includes(`/shop/${B1.slug}`) && !directoryOn.text.includes(A2.slug), `${directoryOn.status}`)
  check('switch on: an unlisted shop\'s store page is not found', storeUnlisted.status === 404 && !storeUnlisted.text.includes(a21.slug), `${storeUnlisted.status}`)
  const followUnlisted = await follow(fanX, A2)
  check('an unlisted shop cannot be followed', followUnlisted.status === 404 && (await followRows(fanX.id, A2.id)).length === 0 && (await stateOf(fanX, A2)).status === 404, `${followUnlisted.status}`)
  await db.query('UPDATE shops SET listed = true WHERE id = $1', [A2.id])

  // ── 26. Switch off: no store page, no follow, and what was followed is kept ─
  await live(false)
  for (const path of [`/shop/${A1.slug}`, '/shops']) {
    const r = await pub(path)
    check(`switch off: ${path === '/shops' ? path : '/shop/<slug>'} is not found`, r.status === 404 && !shows(r, sellers) && !r.text.includes(A1.name), `${r.status}`)
  }
  const followOff = await follow(fanY, A1)
  check('switch off: a seller\'s shop cannot be followed', followOff.status === 404 && (await followRows(fanY.id, A1.id)).length === 0, `${followOff.status}`)
  const stateOff = await stateOf(fanX, A1)
  check('switch off: a seller\'s shop has no state to read', stateOff.status === 404 && !stateOff.text.includes('followers'), `${stateOff.status}`)
  const rowOff = await followedRow(fanX)
  check('switch off: "from shops you follow" is empty', rowOff.status === 200 && JSON.stringify(rowOff.json) === '{"products":[]}', `${rowOff.status} ${rowOff.text.slice(0, 80)}`)
  const followsOff = await call(fanX, 'GET', '/api/follows')
  check('switch off: the followed list names no seller\'s shop', followsOff.status === 200 && followsOff.json?.shops?.length === 0 && !followsOff.text.includes(A1.slug), `${followsOff.status}`)
  check('switch off: the customer\'s follow is untouched', JSON.stringify(await followRows(fanX.id, A1.id)) === JSON.stringify(rowOnce))

  // ── 27. The preview is the platform admin's alone ─────────────────────────
  // A browser's request: the session is the cookie, which is all the preview reads.
  const previewPath = `/preview/shop/${A1.slug}`
  for (const [name, who] of [['a signed-out visitor', null], ['a customer', outsider], ['the shop\'s own owner', aOwner], ['a platform manager', pManager]]) {
    const r = await browse(who, previewPath)
    check(`the preview sends ${name} to sign in`,
      [302, 303, 307, 308].includes(r.status) && header(r, 'location').includes('/login?returnTo=') && !r.text.includes(A1.name) && !shows(r, sellers), `${r.status} ${header(r, 'location').slice(0, 60)}`)
  }
  const previewAdmin = await browse(admin, previewPath)
  check('the preview opens for an admin while the switch is off, and says what it is',
    previewAdmin.status === 200 && previewAdmin.text.includes('Customers cannot see this yet.') && previewAdmin.text.includes(A1.name), `${previewAdmin.status}`)
  check('looking at the preview made nothing public', (await pub(`/shop/${A1.slug}`)).status === 404 && (await pub(`/api/products/${a11.id}`)).status === 404)

  // ── 28. Ranked lists, and a closed shop's own page ────────────────────────
  await live(true)
  const b1Empty = await product(B1.id, category.id, 'B1 Empty', { stock: 0 })
  /** Every id of the ranked list, page after page, or null when a page fails. */
  const bestIds = async () => {
    const ids = []
    for (let n = 1, pages = 1; n <= pages && n <= 60; n++) {
      const r = await pub(`/api/products?sort=best&limit=200&page=${n}`)
      if (r.status !== 200 || !Array.isArray(r.json?.products)) return null
      pages = r.json.totalPages
      ids.push(...r.json.products.map(p => p.id))
    }
    return ids
  }
  const inStockOf = async ids => (await q('SELECT id FROM products WHERE id = ANY($1::text[]) AND (NOT track_inventory OR stock > 0)', [ids])).map(r => r.id)
  const bestOpen = await bestIds()
  check('switch on: the ranked list holds an open shop\'s products', bestOpen !== null && [a11, a12, b11].every(p => bestOpen.includes(p.id)), `${bestOpen?.length ?? 'no'} products`)
  await db.query('UPDATE shops SET daily_order_limit = 2 WHERE id = $1', [A1.id])
  await dayRow(A1.id, 'ranked-1'); await dayRow(A1.id, 'ranked-2')
  const bestFirst = await pub('/api/products?sort=best&limit=200'), bestClosed = await bestIds()
  check('a shop at its limit has no product on any page of the ranked list',
    bestFirst.status === 200 && !shows(bestFirst, [a11, a12]) && bestClosed !== null && ![a11, a12].some(p => bestClosed.includes(p.id)) && bestClosed.includes(b11.id), `${bestFirst.status}`)
  const below = bestClosed === null ? null : inStockBelow(bestClosed, b1Empty.id, await inStockOf(bestClosed))
  check('a sold-out product is below every in-stock product of the ranked list', below !== null && below.length === 0, below === null ? 'the sold-out product is not listed' : `${below.length} in stock below it`)

  const closedStore = await pub(`/shop/${A1.slug}`)
  check('a shop at its limit: its own page opens with the notice and its products',
    closedStore.status === 200 && closedStore.text.includes('Not taking orders right now') && closedStore.text.includes('It opens again tomorrow.') && closedStore.text.includes(a11.slug) && closedStore.text.includes(a12.slug), `${closedStore.status}`)
  const closedState = await stateOf(fanX, A1)
  check('a shop at its limit: its state says it is not taking orders, and why', closedState.status === 200 && closedState.json?.takingOrders === false && closedState.json.reason === 'limit' && closedState.json.following === true, `${closedState.status} ${closedState.text.slice(0, 80)}`)
  const closedFollowed = (await followed(fanX))?.find(s => s.slug === A1.slug)
  check('a shop at its limit stays among the shops its follower follows', closedFollowed?.takingOrders === false, JSON.stringify(closedFollowed ?? null).slice(0, 80))
  const closedSaved = (await call(outsider, 'GET', '/api/wishlist')).json?.wishlist?.find(p => p.id === a11.id)
  check('a shop at its limit: a saved product of it stays on the wishlist', closedSaved?.takingOrders === false, JSON.stringify(closedSaved?.takingOrders ?? null))
  const closedRow = await followedRow(fanX)
  check('a followed shop at its limit gives "from shops you follow" nothing', closedRow.status === 200 && Array.isArray(closedRow.json?.products) && closedRow.json.products.length === 0, `${closedRow.status}`)
  await db.query('DELETE FROM shop_day_orders WHERE shop_id = $1', [A1.id])
  await db.query('UPDATE shops SET daily_order_limit = 10 WHERE id = $1', [A1.id])
  const openStore = await pub(`/shop/${A1.slug}`), openRow = await followedRow(fanX)
  check('the same shop below its limit: no closed notice, and its products are in its follower\'s row',
    openStore.status === 200 && !openStore.text.includes('It opens again tomorrow.') && openRow.json?.products?.length > 0 && openRow.json.products.every(p => [a11.id, a12.id].includes(p.id)), `${openStore.status} ${openRow.json?.products?.length}`)

  // ── 29. The follower lift in search ───────────────────────────────────────
  // Two products that match one invented word equally well, A1's with the higher score.
  const WORD = 'zorvex'
  const liftA = await product(A1.id, category.id, 'Zorvex Cup'), liftB = await product(B1.id, category.id, 'Zorvex Mug')
  await db.query('UPDATE products SET rank_score = 50 WHERE id = $1', [liftA.id])
  await db.query('UPDATE products SET rank_score = 45 WHERE id = $1', [liftB.id])
  /** Which shop's product a search for the word lists first for this caller. */
  const firstFor = async who => {
    const r = await call(who, 'GET', `/api/products?search=${WORD}&sort=best`)
    const two = (r.json?.products ?? []).map(p => p.id).filter(id => id === liftA.id || id === liftB.id)
    return two.length === 2 ? (two[0] === liftA.id ? 'A1' : 'B1') : `${r.status}, ${two.length} of the two listed`
  }
  const plain = [await firstFor(null), await firstFor(fanZ)]
  check('a search lists the higher score first for a visitor and for a customer who follows nothing', plain.every(first => first === 'A1'), plain.join(' | '))
  const lifted = await firstFor(fanY)
  check('a search lifts the shop its caller follows', lifted === 'B1', lifted)
  await db.query('UPDATE products SET stock = 0 WHERE id = $1', [liftB.id])
  const soldOut = await firstFor(fanY)
  check('the lift never puts a sold-out product first', soldOut === 'A1', soldOut)
  // The word leaves the name and stays in the brand: still a match, a weaker one.
  await db.query(`UPDATE products SET stock = 20, name = 'ISO Plain Mug', brand = 'Zorvex' WHERE id = $1`, [liftB.id])
  const weaker = [await firstFor(fanY), await firstFor(fanZ), await firstFor(null)]
  check('the lift never puts a weaker match first, whatever is followed', weaker.every(first => first === 'A1'), weaker.join(' | '))

  // ── 30. No tier name, and nothing private of a shop, on the marketplace face ─
  // B's shop carries a pickup address, a phone and an admin's note; its connection a sealed token.
  const faces = [
    [await pub(`/shop/${B1.slug}`), false], [await pub('/shops'), false], [await pub('/'), false], [await pub(`/products/${b11.slug}`), false],
    [await stateOf(null, B1), true], [await stateOf(fanY, B1), true], [await call(fanY, 'GET', '/api/follows'), true], [await followedRow(fanY), true],
  ]
  check('switch on: the store page, the directory, the home page, a product page, the state and the follows all answer', faces.every(([r]) => r.status === 200), faces.map(([r]) => r.status).join(' '))
  const privateShown = faces.map(([r, json]) => shopPrivateIn(r.text, { values: [PICKUP, PICKUP_PHONE, NOTE, SECRET_MARK], json })).filter(Boolean)
  check('nothing private of a shop is on its store page, the directory, its state or the follows', privateShown.length === 0, privateShown.join(', '))
  const everyone = bodies.filter(b => !b.url.startsWith('/api/vendor') && !b.url.startsWith('/api/admin') && !b.url.startsWith('/preview') && b.who !== admin.id && b.who !== pManager.id)
  const tierNames = everyone.map(b => [b.path, tierNameIn(b.text)]).filter(([, name]) => name !== null)
  check('no public answer or page names a tier', everyone.length > 100 && tierNames.length === 0,
    tierNames.length ? [...new Set(tierNames.map(([path, name]) => `${name} in ${path.slice(0, 50)}`))].slice(0, 6).join(', ') : `only ${everyone.length} answers were read`)
  await live(false)

  // ══ Shop appearance (the marketplace look) ═════════════════════════════════
  // A shop's logo, cover, template and colour: who may read, upload and save them, what may be
  // saved, what an upload accepts and stores, and what the public sees. The upload limits come last.
  const look = id => `/api/vendor/shops/${id}/appearance`
  const imageAt = (id, kind) => `/api/vendor/shops/${id}/image?kind=${kind}`
  const previewAt = id => `/vendor/shops/${id}/appearance/preview`
  /** A multipart upload as the Shop appearance screen sends it: one field `file`. */
  const upload = (who, id, kind, bytes, name = 'picture.png', type = 'image/png') => {
    const form = new FormData()
    form.append('file', new Blob([bytes], { type }), name)
    return send(who, 'POST', imageAt(id, kind), {}, form)
  }
  const png = (width, height, { exif = false } = {}) => {
    let img = sharp({ create: { width, height, channels: 3, background: { r: 30, g: 110, b: 90 } } }).png()
    if (exif) img = img.withMetadata({ exif: { IFD0: { Copyright: `ISO ${TAG}`, ImageDescription: 'invented test picture' } } })
    return img.toBuffer()
  }
  const lookRow = async id => JSON.stringify(await one('SELECT logo, banner, page_template, accent FROM shops WHERE id = $1', [id]))
  const folder = async () => readdir(UPLOADS).catch(() => [])
  // Read into memory first: sharp given a path keeps the file open on Windows, and the cleanup could not delete it.
  const storedMetadata = async name => sharp(await readFile(join(UPLOADS, name))).metadata()
  const accepted = [] // every address an upload answered with: [shopId, url]
  let a1Uploads = 0 // requests that reached A1's hourly counter (signed-in owners and managers of A1 with a valid kind)
  const a1Upload = async (...rest) => { a1Uploads++; const r = await upload(aOwner, A1.id, ...rest); if (r.status === 200 && r.json?.url) accepted.push([A1.id, r.json.url]); return r }

  // Every picture is made before the first upload, and every route of this block is asked once
  // with an answer that touches no counter (a bad kind is refused before A1's hourly counter).
  // "next dev" compiles a route on its first request, or again after a minute unused, and a
  // compile starts the server's modules afresh, the hourly counter included: without this the
  // counter could start again halfway through and the 21st upload would look like the 19th.
  const logoPng = await png(800, 600, { exif: true }), coverPng = await png(2000, 600)
  const smallPng = await png(100, 100), hugePng = await png(6000, 5000), big = await png(5000, 4000)
  const noise = await sharp(randomBytes(1000 * 900 * 3), { raw: { width: 1000, height: 900, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer()
  const moreLogos = await Promise.all([0, 1, 2, 3, 4].map(n => png(600 + n, 600)))
  const moreCovers = await Promise.all([0, 1, 2, 3, 4].map(n => png(1300 + n, 400)))
  const house1 = await one('SELECT id, slug FROM products WHERE shop_id = $1 AND is_active ORDER BY created_at LIMIT 1', [house.id])
  const warmed = [
    await upload(aOwner, A1.id, 'warm', logoPng), await call(aOwner, 'GET', look(A1.id)), await call(aOwner, 'PATCH', look(A1.id), {}),
    await browse(aOwner, previewAt(A1.id)), await call(aOwner, 'POST', '/api/vendor/shops', { name: ' ' }), await call(aOwner, 'PATCH', `/api/vendor/shops/${A1.id}`, {}),
    await pub('/'), await pub('/products'), await pub('/deals'), await pub('/shops'), await pub(`/shop/${A1.slug}`), await pub('/api/products?limit=5'),
    await pub('/api/promotions'), await pub('/api/deals'), await pub(`/products/${house1?.slug}`), await pub(`/api/products/${house1?.id}`),
    await pub(`/api/products/slug/${house1?.slug}`),
  ]
  check('every route of the appearance block answers before the first upload', warmed.every(r => r.status < 500) && warmed[0].status === 400, warmed.map(r => r.status).join(' '))

  // ── 30a. Who may read, upload and save ────────────────────────────────────
  const firstLogo = await a1Upload('logo', logoPng)
  check('A\'s owner uploads a logo to A1', firstLogo.status === 200 && /^\/uploads\/images\/shop-[a-z0-9]+-logo-[a-z0-9]+\.webp$/.test(firstLogo.json?.url ?? '') && firstLogo.json.url.includes(`shop-${A1.id}-logo-`), `${firstLogo.status} ${firstLogo.text.slice(0, 80)}`)
  const storedName = firstLogo.json?.url?.slice(firstLogo.json.url.lastIndexOf('/') + 1)
  const storedMeta = storedName ? await storedMetadata(storedName).catch(e => ({ format: `unreadable (${e.message})` })) : { format: 'missing' }
  const logoFault = storedFault(storedMeta, { width: 512, height: 512 })
  check('the stored logo is the server\'s WebP at 512 by 512 with no metadata', logoFault === null, logoFault ?? '')
  const firstCover = await a1Upload('banner', coverPng)
  const coverName = firstCover.json?.url?.slice(firstCover.json.url.lastIndexOf('/') + 1)
  const coverFault = coverName ? storedFault(await storedMetadata(coverName), { width: 1600, height: 400 }) : `${firstCover.status} ${firstCover.text.slice(0, 80)}`
  check('the stored cover is the server\'s WebP at 1600 by 400 with no metadata', firstCover.status === 200 && coverFault === null, coverFault ?? '')
  const ownerRead = await call(aOwner, 'GET', look(A1.id))
  check('A\'s owner reads A1\'s appearance', ownerRead.status === 200 && ownerRead.json?.canEdit === true && ownerRead.json.logo === null, `${ownerRead.status}`)
  const ownerSave = await call(aOwner, 'PATCH', look(A1.id), { logo: firstLogo.json?.url, banner: firstCover.json?.url, pageTemplate: 'catalogue', accent: 'teal' })
  check('A\'s owner saves A1\'s logo, cover, template and colour',
    ownerSave.status === 200 && (await lookRow(A1.id)) === JSON.stringify({ logo: firstLogo.json?.url, banner: firstCover.json?.url, page_template: 'catalogue', accent: 'teal' }), `${ownerSave.status} ${ownerSave.text.slice(0, 80)}`)
  const managerRead = await call(aManager, 'GET', look(A1.id))
  const managerSave = await call(aManager, 'PATCH', look(A1.id), { accent: 'plum' })
  check('A\'s manager reads and saves A1\'s appearance', managerRead.status === 200 && managerRead.json?.canEdit === true && managerSave.status === 200 && JSON.parse(await lookRow(A1.id)).accent === 'plum', `${managerRead.status} then ${managerSave.status}`)
  const a1Saved = await lookRow(A1.id)
  for (const [name, r] of [
    ['GET', await call(aPacker2, 'GET', look(A1.id))],
    ['PATCH', await call(aPacker2, 'PATCH', look(A1.id), { accent: 'slate' })],
    ['upload', await upload(aPacker2, A1.id, 'logo', logoPng)],
  ]) check(`A's packer is refused the appearance ${name}`, r.status === 404, `${r.status} ${r.text.slice(0, 60)}`)
  for (const [name, r] of [
    ['GET', await call(bOwner, 'GET', look(A1.id))],
    ['PATCH', await call(bOwner, 'PATCH', look(A1.id), { accent: 'slate' })],
    ['upload', await upload(bOwner, A1.id, 'logo', logoPng)],
    ['preview', await browse(bOwner, previewAt(A1.id))],
  ]) check(`B's owner gets not found on A1's appearance ${name}`, r.status === 404 && !r.text.includes(firstLogo.json?.url ?? '(none)'), `${r.status}`)
  check('A\'s packer cannot open A1\'s store preview', (await browse(aPacker2, previewAt(A1.id))).status === 404)
  for (const [name, r] of [
    ['GET', await call(null, 'GET', look(A1.id))],
    ['PATCH', await call(null, 'PATCH', look(A1.id), { accent: 'slate' })],
    ['upload', await upload(null, A1.id, 'logo', logoPng)],
  ]) check(`signed out, the appearance ${name} is 401`, r.status === 401, `${r.status}`)
  const previewOut = await browse(null, previewAt(A1.id))
  check('signed out, the store preview goes to sign in', [302, 303, 307, 308].includes(previewOut.status) && header(previewOut, 'location').includes('/login'), `${previewOut.status} ${header(previewOut, 'location').slice(0, 60)}`)
  const previewOwner = await browse(aOwner, previewAt(A1.id))
  check('A\'s owner opens A1\'s store preview', previewOwner.status === 200 && previewOwner.text.includes(A1.name), `${previewOwner.status}`)
  check('nobody refused changed A1\'s appearance', (await lookRow(A1.id)) === a1Saved)

  // ── 30b. What may be saved ────────────────────────────────────────────────
  const bLogo = await upload(bOwner, B1.id, 'logo', logoPng)
  if (bLogo.status === 200) accepted.push([B1.id, bLogo.json.url])
  const bSave = await call(bOwner, 'PATCH', look(B1.id), { logo: bLogo.json?.url })
  check('B\'s owner uploads and saves B1\'s logo', bLogo.status === 200 && bSave.status === 200, `${bLogo.status} then ${bSave.status}`)
  for (const [name, patch] of [
    ['B1\'s upload address', { logo: bLogo.json?.url }],
    ['B1\'s upload address as the cover', { banner: bLogo.json?.url }],
    ['an https address', { logo: 'https://any-host.example/x.png' }],
    ['a template outside the list', { pageTemplate: 'gallery' }],
    ['a colour outside the list', { accent: '#ff0000' }],
  ]) {
    const r = await call(aOwner, 'PATCH', look(A1.id), patch)
    check(`saving A1 with ${name} is 400 and changes nothing`, r.status === 400 && typeof r.json?.error === 'string' && (await lookRow(A1.id)) === a1Saved, `${r.status} ${r.text.slice(0, 60)}`)
  }
  await call(aOwner, 'PATCH', `/api/vendor/shops/${A1.id}`, { logo: 'https://any-host.example/x.png' })
  check('the shop details route does not write a logo', (await lookRow(A1.id)) === a1Saved)
  const madeWithLogo = await call(aOwner, 'POST', '/api/vendor/shops', { name: 'ISO Logo Try', logo: 'https://any-host.example/x.png' })
  const madeRow = madeWithLogo.json?.id ? await one('SELECT logo FROM shops WHERE id = $1', [madeWithLogo.json.id]) : null
  check('a shop made with a logo in the request has none', madeWithLogo.status === 201 && madeRow !== null && madeRow.logo === null, `${madeWithLogo.status} ${madeWithLogo.text.slice(0, 60)}`)
  if (madeWithLogo.json?.id) {
    const gone = await call(aOwner, 'DELETE', `/api/vendor/shops/${madeWithLogo.json.id}`)
    check('the check removes the shop it made', gone.status === 200 && !(await one('SELECT 1 AS x FROM shops WHERE id = $1', [madeWithLogo.json.id])), `${gone.status}`)
  }

  // ── 30c. What an upload refuses ───────────────────────────────────────────
  const refusedFiles = [
    ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512"/></svg>'), 'logo.svg', 'image/svg+xml', UPLOAD_SENTENCES.type],
    ['a GIF', Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0, 2, 0, 2, 0x80, 0, 0]), Buffer.alloc(64)]), 'logo.gif', 'image/gif', UPLOAD_SENTENCES.type],
    ['a text file named .png', Buffer.from('This is not a picture.\n'.repeat(40)), 'logo.png', 'image/png', UPLOAD_SENTENCES.type],
    [`a ${(noise.length / 1048576).toFixed(1)} MB logo`, noise, 'big.png', 'image/png', UPLOAD_SENTENCES.tooBigLogo],
    ['a 100 by 100 logo', smallPng, 'small.png', 'image/png', UPLOAD_SENTENCES.tooSmallLogo],
    ['a 30-million-pixel PNG', hugePng, 'huge.png', 'image/png', UPLOAD_SENTENCES.tooLarge],
  ]
  check('the large logo is over 2 MB', noise.length > 2 * 1048576, `${noise.length} bytes`)
  for (const [name, bytes, file, type, sentence] of refusedFiles) {
    const before = await folder()
    const r = await a1Upload('logo', bytes, file, type)
    const added = addedFiles(before, await folder())
    check(`an upload of ${name} is refused with its sentence and writes nothing`, r.status === 400 && r.json?.error === sentence && added.length === 0, `${r.status} ${r.json?.error ?? r.text.slice(0, 60)} ${added.join(' ')}`)
  }

  // ── 30d. Public: the switch off carries no look; on, the shop's own logo ───
  // The house shop's own product too: its shop is in the JSON answers whether the switch is on or not.
  const facePaths = ['/', '/products', '/deals', '/api/products?limit=50', `/api/products?slugs=${house1?.slug}`, '/api/promotions', '/api/deals',
    `/products/${house1?.slug}`, `/api/products/${house1?.id}`, `/api/products/slug/${house1?.slug}`, `/products/${a11.slug}`, `/api/products/${a11.id}`, `/shop/${A1.slug}`]
  const offFaces = []
  for (const path of facePaths) offFaces.push([path, await pub(path)])
  const offLook = offFaces.map(([path, r]) => [path, lookFieldIn(r.text)]).filter(([, key]) => key)
  check('switch off: no public answer carries accent, banner or pageTemplate', house1 !== null && offLook.length === 0, offLook.map(([p, k]) => `${k} in ${p}`).join(', '))
  await live(true)
  const onList = await pub('/api/products?limit=50'), storeA1 = await pub(`/shop/${A1.slug}`)
  // The same rule, with the switch on, finds the colour it must not find with the switch off: it is not passing for want of matching.
  check('switch on: the shop\'s colour is in the public answers, as it should be', lookFieldIn(onList.text) === 'accent', `${lookFieldIn(onList.text)}`)
  const has = (r, url) => !!url && (r.text.includes(url) || r.text.includes(encodeURIComponent(url)))
  check('switch on: A1\'s store page shows A1\'s logo and never B1\'s', storeA1.status === 200 && has(storeA1, firstLogo.json?.url) && !has(storeA1, bLogo.json?.url), `${storeA1.status}`)
  for (const path of ['/shops', '/', `/products/${a11.slug}`, `/api/products/${a11.id}`, `/shop/${B1.slug}`]) await pub(path)
  await live(false)

  // ── 30e. Limits: two files a kind, one picture at a time, 20 an hour ───────
  // Last, because A1's hourly counter lives in the server's memory until the hour is up.
  for (const bytes of moreLogos) await a1Upload('logo', bytes)
  const logos = filesOf(await folder(), A1.id, 'logo')
  check('after five logo uploads with no save, A1 holds no more than two logo files', logos.length <= 2 && logos.includes(storedName), `${logos.length}: ${logos.join(' ')}`)
  for (const bytes of moreCovers) await a1Upload('banner', bytes)
  const covers = filesOf(await folder(), A1.id, 'banner')
  check('after five cover uploads with no save, A1 holds no more than two cover files', covers.length <= 2 && covers.includes(coverName), `${covers.length}: ${covers.join(' ')}`)
  // Two uploads at the same moment, to A2 (A1's counter is kept for the limit below): large covers, so the work overlaps.
  const pair = await Promise.all([upload(aOwner, A2.id, 'banner', big), upload(aOwner, A2.id, 'banner', big)])
  for (const r of pair) if (r.status === 200 && r.json?.url) accepted.push([A2.id, r.json.url])
  const fault = pairFault(...pair.map(r => ({ status: r.status, error: r.json?.error ?? null })))
  check('two uploads at the same moment: one accepted, the other busy or accepted after it', fault === null, fault ?? '')
  notes.push(`two uploads at the same moment answered ${pair.map(r => r.status).join(' and ')}`)
  // Fill A1's hour with refused files (they count too), then go on until the first 429, at most 20
  // more: a 429 that comes later than the 21st shows how many requests the counter forgot.
  while (a1Uploads < 20) await a1Upload('logo', Buffer.from('not a picture'), 'filler.png')
  let over = await a1Upload('logo', logoPng)
  while (over.status !== 429 && a1Uploads < 40) over = await a1Upload('logo', Buffer.from('not a picture'), 'filler.png')
  check('the 21st upload to A1 within the hour is refused with 429 and its sentence',
    a1Uploads === 21 && over.status === 429 && over.json?.error === UPLOAD_SENTENCES.tooMany && Number(over.headers.get('retry-after')) > 0,
    over.status === 429 ? `the first 429 was upload ${a1Uploads}: the server forgot ${a1Uploads - 21} (did a route compile during the block?)` : `${over.status} ${over.text.slice(0, 80)}`)
  const otherShop = await upload(aOwner, A2.id, 'logo', logoPng)
  if (otherShop.status === 200) accepted.push([A2.id, otherShop.json.url])
  check('an upload to A2, another shop of the same vendor, is still accepted', otherShop.status === 200, `${otherShop.status} ${otherShop.text.slice(0, 60)}`)
  notes.push('the upload counters (20 an hour per shop) live in the dev server\'s memory: restart the dev server to clear the hour\'s counter. Each run seeds new shops, so a second run is not blocked by the first.')
  notes.push('"a vendor\'s save does not change the cached home page" needs a production build: it is checked in Task 34, not here')

  // Nothing public ever carried an address that was uploaded and never saved.
  const savedUrls = [firstLogo.json?.url, firstCover.json?.url, bLogo.json?.url]
  const unsaved = accepted.map(([, u]) => u).filter(u => !savedUrls.includes(u))
  const publicBodies = bodies.filter(b => !b.url.startsWith('/api/vendor') && !b.url.startsWith('/vendor') && !b.url.startsWith('/api/admin'))
  const unsavedShown = publicBodies.filter(b => unsaved.some(u => b.text.includes(u) || b.text.includes(encodeURIComponent(u))))
  check('no public body carries the address of an upload that was never saved', unsaved.length > 5 && unsavedShown.length === 0, unsavedShown.map(b => b.path.slice(0, 60)).join(', ') || `${unsaved.length} unsaved`)

  // ── 30f. The blacklist: a block is the admin's, and its private note never leaves the admin ──
  // The blocks are written here directly (the admin route also clears category pictures, and the
  // check's products share /logo.png). Six blocks on A's products, one on B's.
  const BLOCK_NOTE = `ISO private block note ${TAG}`
  const blacklistFrom = bodies.length
  const a13 = await product(A1.id, category.id, 'A1 Extra One'), a14 = await product(A1.id, category.id, 'A1 Extra Two')
  const blockOf = async (p, s) => (await one(
    `INSERT INTO product_blocks (id, product_id, sku, daraz_item_ids, shop_id, shop_name, product_name, reason, note, active_key, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'counterfeit', $8, $3, $9, now()) RETURNING id`,
    [createId(), p.id, p.sku, [p.sku.slice(3)], s.id, s.name, p.name, BLOCK_NOTE, admin.id])).id
  const aBlocks = []
  for (const p of [a11, a12, a21, a22, a13, a14]) aBlocks.push(await blockOf(p, [a11, a12, a13, a14].includes(p) ? A1 : A2))
  const bBlock = await blockOf(b11, B1)
  await db.query(`UPDATE products SET blocked_at = now() WHERE id = ANY($1::text[])`, [[a11, a12, a21, a22, a13, a14, b11].map(p => p.id)])
  const askReview = (who, ids, message = 'ISO check: please look again.') => call(who, 'POST', '/api/vendor/blacklist/review', { kind: 'product', ids, message })
  const onB = await askReview(aOwner, [bBlock])
  check('vendor A cannot ask for a review of B\'s block', onB.status === 404 && (await one('SELECT review_requested_at FROM product_blocks WHERE id = $1', [bBlock])).review_requested_at === null, `${onB.status}`)
  const aBlocked = await call(aOwner, 'GET', '/api/vendor/products')
  check('A\'s products list shows its blocks and never a note key', aBlocked.status === 200 && aBlocked.json?.products?.length > 0 && !/"note"\s*:/.test(aBlocked.text) && !aBlocked.text.includes(BLOCK_NOTE), `${aBlocked.status}`)
  check('a MANAGER is refused the blacklist', (await call(pManager, 'GET', '/api/admin/blacklist')).status === 403)
  const managerPage = await browse(pManager, '/admin/products')
  check('a MANAGER\'s products page has no Blacklist button and no private note', managerPage.status === 200 && !managerPage.text.includes('Blacklist (') && !managerPage.text.includes(BLOCK_NOTE), `${managerPage.status}`)
  const managerList = await call(pManager, 'GET', '/api/products?status=blocked&limit=50')
  check('a MANAGER\'s staff product list carries no private note', managerList.status === 200 && !managerList.text.includes(BLOCK_NOTE), `${managerList.status}`)
  if (noOrders !== null) {
    notes.push('the review requests were not sent: a setting that could send a message is still live (see "test orders can be placed")')
  } else {
    // ORDER_NOTIFICATION_EMAIL is set aside since section 18, so the five accepted requests email no one.
    // Sent at once, as a hostile seller would: the limits hold in the write, not only in a read before it.
    const burst = await Promise.all(Array.from({ length: 6 }, () => askReview(aOwner, [aBlocks[0]])))
    const burstOk = burst.filter(r => r.status === 200).length
    check('six requests at once for one block: one is accepted, the others answer 409',
      burstOk === 1 && burst.every(r => r.status === 200 || r.status === 409), burst.map(r => r.status).join(','))
    const rest = await Promise.all(aBlocks.slice(1, 6).map(id => askReview(aOwner, [id])))
    const restOk = rest.filter(r => r.status === 200).length
    const refused = rest.filter(r => r.status !== 200)
    check('five more at once on other blocks: four are accepted, and the sixth of the day answers 429 with its sentence',
      restOk === 4 && refused.length === 1 && refused[0].status === 429 && refused[0].json?.error === 'You can ask for 5 reviews a day. Try again tomorrow.',
      `${rest.map(r => r.status).join(',')} ${refused[0]?.json?.error ?? ''}`)
    const stamped = await one('SELECT count(*)::int AS n FROM product_blocks WHERE id = ANY($1::text[]) AND review_requested_at IS NOT NULL', [aBlocks])
    check('exactly five of the blocks carry a review request', stamped.n === 5, `${stamped.n}`)
  }
  const noteShown = bodies.slice(blacklistFrom).filter(b => b.who !== admin.id && b.text.includes(BLOCK_NOTE))
  check('no answer to anyone but the admin holds the block\'s private note', noteShown.length === 0, noteShown.map(b => b.path.slice(0, 70)).join(', '))
  await db.query('DELETE FROM product_blocks WHERE id = ANY($1::text[])', [[...aBlocks, bBlock]])
  await db.query(`UPDATE products SET blocked_at = NULL WHERE id = ANY($1::text[])`, [[a11, a12, a21, a22, a13, a14, b11].map(p => p.id)])

  // ══ Vendor selling (isolation-selling.mjs) ══════════════════════════════════
  // Website orders, credit, rates, the selling setup, the admin's doors, top-ups and withdrawals,
  // the platform vendor, checkout off with orders open, the house path with the switches off, an
  // old app, the staff side, customer details, overdraw, a repeat, saved guests, suspension.
  let sellingReaders = [] // who may read B1's pickup details: its customer, on a delivered order's invoice
  if (noOrders !== null) {
    notes.push('the selling sections were not run: a setting that could send a message is still live (see "test orders can be placed")')
  } else {
    sellingReaders = await sellingChecks({
      db, q, one, call, send, browse, check, notes, bodies, admin, TAG, mail, BASE, profile, member, vendor, setting, putSetting, setLive,
      house, houseItem, category, A, B, A1, A2, B1, aOwner, aManager, aPacker: aPacker2, bOwner, bManager, outsider, pManager, a12, a21, b11, PICKUP, PICKUP_PHONE,
    })
  }

  // ── 31. Nothing private left the server ───────────────────────────────────
  // The sellers' products carry a cost price, a barcode and a supplier; B carries an admin note and a pickup address.
  const since = bodies.slice(privateFrom)
  const staff = [admin.id, pManager.id], bPeople = [bOwner.id, bManager.id]
  const costs = since.filter(b => !staff.includes(b.who) && (/"costPrice":\s*[0-9]/.test(b.text) || /"(supplierId|barcode)":\s*"/.test(b.text) || b.text.includes(SUPPLIER) || b.text.includes('ISOBAR')))
  check('no public or vendor response holds a cost price, a supplier or a barcode', since.length > 100 && costs.length === 0, costs.map(l => l.path.slice(0, 70)).join(', '))
  // B1's own customer reads B1's pickup address and phone on the invoice of a delivered order (the selling sections).
  const told = since.filter(b => b.who !== admin.id && (b.text.includes(NOTE) || (![...bPeople, ...sellingReaders].includes(b.who) && (b.text.includes(PICKUP) || b.text.includes(PICKUP_PHONE)))))
  check('no response holds another vendor\'s pickup address or phone, or the admin\'s note', told.length === 0, told.map(l => l.path.slice(0, 70)).join(', '))
  const rules = bodies.filter(b => !b.url.startsWith('/api/vendor') && !b.url.startsWith('/api/admin') && /pricePercent|dailyOrderLimit|price_percent/.test(b.text))
  check('no public response holds a shop\'s price rule or daily limit', rules.length === 0, rules.map(l => l.path.slice(0, 70)).join(', '))

  // ── 32. No response anywhere carried a token ──────────────────────────────
  const leaks = bodies.filter(b => /tokensEnc|tokens_enc|accessToken|refreshToken/.test(b.text) || b.text.includes(SECRET_MARK))
  check('no response contains Daraz tokens', leaks.length === 0, leaks.map(l => l.path).join(', '))
} catch (err) {
  failures.push(`the check itself failed: ${err.stack ?? err.message}`)
}

for (const n of notes) console.log(`note: ${n}`)
if (askedTwice.length) console.log(`note: ${askedTwice.length} read(s) were answered with 500 and asked again: ${[...new Set(askedTwice)].map(p => p.slice(0, 70)).join(', ')}`)
if (failures.length) {
  exitCode = 1
  console.error(`FAILED ${failures.length} of ${passed + failures.length} checks:`)
  for (const f of failures) console.error(`  - ${f}`)
} else {
  console.log(`all ${passed} checks passed`)
}
// Puts the switch, the house shop and the set-aside settings back, removes the seed, and exits.
await finish(exitCode)
