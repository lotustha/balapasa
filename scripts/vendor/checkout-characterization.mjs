/**
 * Records what a house-only checkout does today, and what happens to a house order afterwards, so
 * that every later change to the order route, a mail or stock can be compared against it.
 *
 *   node scripts/vendor/fake-courier.mjs                               (in another terminal)
 *   npx next dev --webpack                                              (in another terminal)
 *   node scripts/vendor/checkout-characterization.mjs --base http://localhost:3000 --out <file> [--like <before>] [--life | --delivery | --helloservice | --quote] [--port 4599]
 *   node scripts/vendor/checkout-characterization.mjs --compare <before> <after>
 *
 * --out records the checkout scenarios (or, with --life, the life of a house order) to <file>.
 * --delivery records the shipping routes (coverage for a valley, an outside-valley, a remote address
 * and with no partner active; estimate) and assign-delivery (GET, POST) and cancel-delivery for
 * Pick & Drop and for Pathao, in the old request format and in the new one (`{ provider, ... }`),
 * and the "change the customer's delivery charge" route.
 * --helloservice books two orders with Hello Service on the fake and walks them through its
 * webhook (bulk-status answers picked_up, then delivered: SHIPPED, then DELIVERED with COD paid;
 * returned: the status is left alone and a flagged log added), a comment, a wrong secret, the
 * setup test post, an unknown tracking id, and the delivery-status cron. For the run it makes or
 * repoints the platform's Hello Service row (FAKE keys, a webhook secret made for the run, the
 * fake's address) and deletes or restores it at the end; the cron step needs CRON_SECRET in
 * .env.local and is left out when other house orders are due for a re-check.
 * --quote records /api/shipping/quote for a valley address, an address outside the valley, an
 * address that matches nothing, a valley address while Pick & Drop's rate call answers 500
 * (the fake's /_pnd-fail), a bad mobile number and an unknown product. It sets up the Hello
 * Service row as --helloservice does (with the default rates 75 and 150) and adds the fake's two
 * cities to hsn_cities (FAKE-KALANKI 9001 in the valley, FAKE-POKHARA 9002 outside), deleted at
 * the end. Each token is recorded as its payload without the expiry, which changes every run.
 * --like reuses the products of an earlier record, so two runs buy the same things.
 * --compare prints every difference and exits 1 when there is one ("info:" lines are not).
 *
 * It needs EMAIL_CAPTURE_DIR in .env.local naming an existing folder (the dev server then writes
 * every mail there and sends none) and the fake courier answering on 127.0.0.1. For the run it
 * changes things that are not its own, and puts each back on any exit (a killed run is put right
 * by the next one, from a note it keeps in app_settings):
 *   - WHATSAPP_ACCESS_TOKEN is set aside (quiet.mjs), so no order messages a phone;
 *   - ORDER_NOTIFICATION_EMAIL and LOW_STOCK_NOTIFICATION_EMAIL point at chartest-admin@example.invalid,
 *     so the admin new-order and low-stock mails are in the record;
 *   - PAYMENT_ESEWA_ENABLED is 'true', so the eSewa scenario reaches the form it signs;
 *   - the base URLs of the platform's Pick & Drop and Pathao rows point at the fake courier
 *     (is_mock untouched); the app's courier caches are emptied through the logistics settings
 *     route while the rows point at the fake, and the run waits 31 seconds for the app's own
 *     30 second caches before its first order.
 * It seeds two customers (chartest-*@example.invalid), a coupon and store credit, and deletes
 * everything it made at the end: orders and every row naming them, customers and every row naming
 * them, the coupon, the courier tokens it caused, the order code counters it moved; stock is put
 * back. It never calls a payment gateway: the Khalti order is not placed, and the payment
 * callbacks recorded are the ones that answer before any gateway call.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from 'dotenv'
import pg from 'pg'
import { SignJWT } from 'jose'
import { useUtc } from '../daraz/utc.mjs'
import { assertLocalOnly, databaseUrl } from './local-only.mjs'
import { park, quietRefusal, restore as restoreParked } from './quiet.mjs'
import { compareRecords, missingMails, normalize } from './checkout-characterization-rules.mjs'

config({ path: '.env.local', quiet: true })

const argv = process.argv.slice(2)
const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)

// ── --compare: pure, needs nothing running ──────────────────────────────────
if (argv.includes('--compare')) {
  const i = argv.indexOf('--compare')
  const [a, b] = [argv[i + 1], argv[i + 2]]
  if (!a || !b) { console.error('usage: --compare <before> <after>'); process.exit(2) }
  const before = JSON.parse(readFileSync(a, 'utf8')), after = JSON.parse(readFileSync(b, 'utf8'))
  const missing = [...missingMails(before).map(m => `before: ${m}`), ...missingMails(after).map(m => `after: ${m}`)]
  const lines = compareRecords(before, after)
  for (const l of [...missing, ...lines]) console.log(l)
  const diffs = lines.filter(l => !l.startsWith('info:')).length + missing.length
  console.log(diffs === 0 ? `no differences (${before.scenarios.length} scenarios)` : `${diffs} difference(s)`)
  process.exit(diffs === 0 ? 0 : 1)
}

const BASE = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')
const OUT = arg('--out')
const LIKE = arg('--like')
const LIFE = argv.includes('--life')
const DELIVERY = argv.includes('--delivery')
const HSN = argv.includes('--helloservice')
const QUOTE = argv.includes('--quote')
const PORT = Number(arg('--port') ?? 4599)
const FAKE = `http://127.0.0.1:${PORT}`

assertLocalOnly('the checkout characterization')
if (!OUT) { console.error('usage: --base <url> --out <file> [--like <before>] [--life | --delivery | --helloservice | --quote]'); process.exit(2) }
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('refusing: --base must be a local server'); process.exit(2) }
const CAPTURE = (process.env.EMAIL_CAPTURE_DIR ?? '').trim()
if (!CAPTURE || !existsSync(CAPTURE) || !statSync(CAPTURE).isDirectory()) {
  console.error('refusing: EMAIL_CAPTURE_DIR in .env.local must name an existing folder (and the dev server must have been started with it)')
  process.exit(2)
}
try {
  const r = await fetch(`${FAKE}/_requests`)
  if (!r.ok) throw new Error(`status ${r.status}`)
} catch (err) {
  console.error(`refusing: the fake courier does not answer on ${FAKE} (node scripts/vendor/fake-courier.mjs): ${err.message}`)
  process.exit(2)
}

const db = new pg.Client({ connectionString: databaseUrl() })
await db.connect()
await useUtc(db)
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0] ?? null
const sleep = ms => new Promise(r => setTimeout(r, ms))

// ── What the run changes and puts back ──────────────────────────────────────
const NOTE = 'chartest-saved-state'
const ADMIN_MAIL = 'chartest-admin@example.invalid'
const SETTINGS = { ORDER_NOTIFICATION_EMAIL: ADMIN_MAIL, LOW_STOCK_NOTIFICATION_EMAIL: ADMIN_MAIL, PAYMENT_ESEWA_ENABLED: 'true' }
const PARKED = ['WHATSAPP_ACCESS_TOKEN']
const COUPON = 'CHARTEST10'
const SIGNUP = 'chartest-signup@example.invalid'
const setting = async key => (await one('SELECT value FROM app_settings WHERE key = $1', [key]))?.value ?? null
const putSetting = (key, value) => db.query(
  `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`, [key, value])

let state = null
const saveNote = () => putSetting(NOTE, JSON.stringify(state))

/** Deletes every row the run made and puts back everything it changed, from the note. Safe twice. */
async function putBack(s) {
  const orderIds = [...new Set([...(s.orders ?? []), ...(await q(
    `SELECT id FROM orders WHERE email LIKE 'chartest-%@example.invalid' OR user_id = ANY($1::text[])`, [s.profiles ?? []])).map(r => r.id)])]
  if (orderIds.length) {
    await db.query('DELETE FROM inventory_logs WHERE reference_id = ANY($1::text[])', [orderIds])
    for (const { table_name: t } of await q(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'order_id' AND table_name <> 'orders'`)) {
      await db.query(`DELETE FROM "${t}" WHERE order_id::text = ANY($1::text[])`, [orderIds])
    }
    await db.query('DELETE FROM orders WHERE id = ANY($1::text[])', [orderIds])
  }
  const profiles = [...new Set([...(s.profiles ?? []), ...(await q(`SELECT id FROM profiles WHERE email LIKE 'chartest-%@example.invalid'`)).map(r => r.id)])]
  if (profiles.length) {
    const tables = (await q(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'user_id' AND table_name <> 'profiles'`)).map(r => r.table_name)
    // Some rows name others (a referral names a code): a few passes take them in any order.
    for (let pass = 0; pass < 4; pass++) {
      for (const t of tables) await db.query(`DELETE FROM "${t}" WHERE user_id::text = ANY($1::text[])`, [profiles]).catch(() => {})
    }
    await db.query('DELETE FROM profiles WHERE id::text = ANY($1::text[])', [profiles])
  }
  if (s.couponMade) await db.query('DELETE FROM coupons WHERE code = $1', [COUPON])
  for (const p of s.products ?? []) {
    await db.query('UPDATE products SET stock = $2, updated_at = $3::timestamp WHERE id = $1', [p.id, p.stock, p.updated_at])
  }
  if (s.counters) {
    const before = new Map(s.counters.map(c => [c.prefix, c]))
    for (const c of await q('SELECT prefix FROM order_code_counters')) {
      const was = before.get(c.prefix)
      if (!was) await db.query('DELETE FROM order_code_counters WHERE prefix = $1', [c.prefix])
      else await db.query('UPDATE order_code_counters SET next_value = $2, updated_at = $3::timestamp WHERE prefix = $1', [c.prefix, was.next_value, was.updated_at])
    }
  }
  if (s.tokens) await db.query('DELETE FROM pathao_tokens WHERE NOT (id = ANY($1::text[]))', [s.tokens])
  if (s.settings) {
    for (const [key, value] of Object.entries(s.settings)) {
      if (value === null) await db.query('DELETE FROM app_settings WHERE key = $1', [key])
      else await putSetting(key, value)
    }
  }
  await restoreParked(db)
  if (s.hsnRowMade) await db.query(`DELETE FROM logistics_settings WHERE provider = 'HELLOSERVICE'`)
  if (s.hsnCitiesMade?.length) await db.query('DELETE FROM hsn_cities WHERE id = ANY($1::int[])', [s.hsnCitiesMade])
  if (s.logistics) {
    const cols = (await q(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'logistics_settings' AND column_name <> 'id'`))
      .map(r => `"${r.column_name}"`).join(', ')
    for (const row of s.logistics) {
      await db.query(`UPDATE logistics_settings SET (${cols}) = (SELECT ${cols} FROM json_populate_record(NULL::logistics_settings, $1::json)) WHERE id = $2`,
        [JSON.stringify(row), row.id])
    }
  }
  await db.query('DELETE FROM app_settings WHERE key = $1', [NOTE])
}

let ending = false
async function finish(code) {
  if (ending) return
  ending = true
  try {
    // The app's courier caches were filled from the fake: empty them while the rows still point
    // there (the settings route reads the row's own base URL), then put the rows back.
    if (state?.logistics && adminToken && await pointedAtFake()) await bustCourierCaches().catch(() => {})
    if (state) await putBack(state)
  } catch (err) {
    console.error(`could not put everything back: ${err.message}. Run the characterization again to put it back.`)
    code = code || 1
  }
  await db.end().catch(() => {})
  process.exit(code)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(signal, () => { console.error(`\n${signal}: putting things back`); void finish(130) })
process.on('uncaughtException', err => { console.error(err); void finish(1) })
process.on('unhandledRejection', err => { console.error(err); void finish(1) })

// ── HTTP ────────────────────────────────────────────────────────────────────
const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? 'development-only-secret-not-for-production')
const tokenFor = p => new SignJWT({ sub: p.id, email: p.email, role: p.role, name: p.name ?? undefined })
  .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('1h').setIssuedAt().sign(secret)
let adminToken = null

async function call(method, path, { body, cookie, bearer, raw = false } = {}) {
  const headers = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (cookie) headers.cookie = `auth-token=${cookie}`
  if (bearer) headers.authorization = `Bearer ${bearer}`
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)), redirect: 'manual' })
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not json */ }
  return { status: res.status, json, text, location: res.headers.get('location') }
}
const keysOf = r => (r.json && typeof r.json === 'object' && !Array.isArray(r.json) ? Object.keys(r.json).sort() : [])

/** True only while both courier rows point at 127.0.0.1: the settings route then reaches nothing real. */
async function pointedAtFake() {
  const rows = await q('SELECT base_url FROM logistics_settings')
  return rows.length > 0 && rows.every(b => (b.base_url ?? '').startsWith('http://127.0.0.1:'))
}

async function bustCourierCaches() {
  if (!(await pointedAtFake())) throw new Error('the courier rows do not point at the fake courier')
  for (const row of state.logistics) {
    const r = await call('PATCH', '/api/admin/logistics', { body: { provider: row.provider, isActive: row.is_active }, cookie: adminToken })
    if (r.status !== 200) throw new Error(`the logistics settings route answered ${r.status} for ${row.provider}`)
  }
}

// ── The capture folder and the fake's request log ──────────────────────────
const captured = () => new Set(readdirSync(CAPTURE).filter(f => f.endsWith('.json')))
async function newMails(before, mustMail) {
  const deadline = Date.now() + 20_000
  let files = []
  for (;;) {
    files = [...captured()].filter(f => !before.has(f))
    const events = files.map(f => { try { return JSON.parse(readFileSync(join(CAPTURE, f), 'utf8')).event } catch { return null } })
    if (mustMail.every(e => events.includes(e)) || Date.now() > deadline) break
    await sleep(300)
  }
  await sleep(1500) // a mail sent a moment later belongs to this scenario too
  files = [...captured()].filter(f => !before.has(f)).sort()
  for (const f of files) before.add(f)
  return files.map(f => {
    const m = JSON.parse(readFileSync(join(CAPTURE, f), 'utf8'))
    return { event: m.event, to: m.to, subject: m.subject, html: m.html }
  })
}
const fakeRequests = async () => (await (await fetch(`${FAKE}/_requests`)).json()).map(r => ({ method: r.method, path: r.path, body: r.body }))
const clearFake = () => fetch(`${FAKE}/_requests`, { method: 'DELETE' })

// ── The record ──────────────────────────────────────────────────────────────
const record = { kind: DELIVERY ? 'delivery' : HSN ? 'helloservice' : QUOTE ? 'quote' : LIFE ? 'life' : 'checkout', products: null, known: {}, scenarios: [] }
const know = (value, label) => { if (value && !(value in record.known)) record.known[value] = label }
let orderCount = 0
const knowOrder = row => {
  know(row.id, `order-${++orderCount}`)
  if (row.order_code) know(row.order_code, `${row.order_code.replace(/-\d+$/, '')}-<n>`)
  state.orders.push(row.id)
}

const rowsOf = async (sql, ids) => (ids.length ? (await q(sql, [ids])).map(r => r.r) : [])
async function ordersSince(t0) {
  return (await q('SELECT id FROM orders WHERE created_at >= $1::timestamp ORDER BY created_at, id', [t0])).map(r => r.id)
}
async function readOrders(ids) {
  const orders = await rowsOf('SELECT row_to_json(o) AS r FROM orders o WHERE id = ANY($1::text[]) ORDER BY created_at, id', ids)
  for (const o of orders) {
    o.items = (await q('SELECT row_to_json(i) AS r FROM order_items i WHERE order_id = $1 ORDER BY name, variant_id NULLS FIRST', [o.id])).map(r => r.r)
  }
  return orders
}
const stockOf = async () => Object.fromEntries((await q('SELECT id, stock FROM products WHERE id = ANY($1::text[])', [productIds])).map(r => [r.id, r.stock]))
const walletOf = async userId => (await one('SELECT id, balance FROM store_credits WHERE user_id = $1', [userId]))

/**
 * Runs one step: the requests in `act`, then reads everything the step can have changed.
 * `orders` are ids that already existed and are read again after the step.
 */
async function step(name, mustMail, act, { orders: existing = [], wallet = null, loyaltyUser = null, settleMs = 0 } = {}) {
  await clearFake()
  const mailsBefore = captured()
  const stockBefore = await stockOf()
  const couponBefore = (await one('SELECT used_count FROM coupons WHERE code = $1', [COUPON]))?.used_count ?? null
  const walletBefore = wallet ? await walletOf(wallet) : null
  const t0 = (await one(`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') AS t`)).t
  const r = await act()
  const mails = await newMails(mailsBefore, r.status < 400 ? mustMail : [])
  if (settleMs) await sleep(settleMs)
  const created = await ordersSince(t0)
  for (const id of created) if (!state.orders.includes(id)) knowOrder(await one('SELECT id, order_code FROM orders WHERE id = $1', [id]))
  await saveNote()
  const ids = [...new Set([...existing, ...created])]
  const stockAfter = await stockOf()
  const walletAfter = wallet ? await walletOf(wallet) : null
  const s = {
    name, mustMail: r.status < 400 ? mustMail : [],
    status: r.status, keys: keysOf(r), answer: r.json ?? (r.location ? { location: r.location } : r.text.slice(0, 200)),
    ordersCreated: created.length,
    orders: await readOrders(ids),
    stock: Object.fromEntries(productIds.map(id => [id, stockAfter[id] - stockBefore[id]])),
    inventoryLogs: await rowsOf(`SELECT row_to_json(l) AS r FROM inventory_logs l WHERE reference_id = ANY($1::text[]) AND created_at >= '${t0}'::timestamp ORDER BY product_id, created_at`, ids),
    statusLogs: await rowsOf(`SELECT row_to_json(l) AS r FROM order_status_logs l WHERE order_id = ANY($1::text[]) AND created_at >= '${t0}'::timestamp ORDER BY created_at, raw_status`, ids),
    dayRows: await rowsOf('SELECT row_to_json(d) AS r FROM shop_day_orders d WHERE order_id = ANY($1::text[]) ORDER BY order_id', ids),
    couponUsed: couponBefore === null ? null : ((await one('SELECT used_count FROM coupons WHERE code = $1', [COUPON])).used_count - couponBefore),
    mails,
    courier: await fakeRequests(),
  }
  if (wallet) {
    s.wallet = {
      balanceChange: Math.round(((walletAfter?.balance ?? 0) - (walletBefore?.balance ?? 0)) * 100) / 100,
      ledger: walletAfter ? (await q(`SELECT row_to_json(t) AS r FROM store_credit_transactions t WHERE credit_id = $1 AND created_at >= '${t0}'::timestamp ORDER BY created_at`, [walletAfter.id])).map(x => x.r) : [],
    }
  }
  if (loyaltyUser) {
    const account = await one('SELECT id FROM loyalty_accounts WHERE user_id = $1', [loyaltyUser])
    if (account) know(account.id, 'loyalty-account')
    s.loyalty = {
      account: (await one('SELECT row_to_json(a) AS r FROM loyalty_accounts a WHERE user_id = $1', [loyaltyUser]))?.r ?? null,
      ledger: (await q('SELECT row_to_json(t) AS r FROM loyalty_transactions t JOIN loyalty_accounts a ON a.id = t.account_id WHERE a.user_id = $1 ORDER BY t.created_at', [loyaltyUser])).map(x => x.r),
    }
  }
  if (r.extra) Object.assign(s, r.extra)
  record.scenarios.push(s)
  console.log(`${name}: ${r.status}${created.length ? `, ${created.length} order(s)` : ''}${mails.length ? `, ${mails.length} mail(s)` : ''}${s.courier.length ? `, ${s.courier.length} courier request(s)` : ''}`)
  return { r, created }
}

// ── Set up ──────────────────────────────────────────────────────────────────
const leftover = await setting(NOTE)
if (leftover !== null) {
  console.log('a note from an earlier run that did not finish was found: putting its changes back first')
  await putBack(JSON.parse(leftover))
}

const admin = await one(`SELECT id, email, role, name FROM profiles WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1`)
if (!admin) { console.error('refusing: no ADMIN profile on this database'); await db.end(); process.exit(2) }
adminToken = await tokenFor(admin)

// Three active house products: one with priced variants, one more, one without variants.
const HOUSE_PRODUCT = `p.is_active AND p.blocked_at IS NULL AND p.track_inventory AND p.kind <> 'BUNDLE' AND NOT p.free_delivery
  AND p.max_per_customer_on_sale IS NULL AND p.stock BETWEEN 20 AND 100000
  AND NOT EXISTS (SELECT 1 FROM suppliers s WHERE s.id = p.supplier_id AND s.email IS NOT NULL)
  AND (p.shop_id IS NULL OR p.shop_id IN (SELECT sh.id FROM shops sh JOIN vendors v ON v.id = sh.vendor_id WHERE v.is_platform))
  AND COALESCE(p.sale_price, p.price) BETWEEN 100 AND 1500`
const priced = `(SELECT count(*) FROM product_variants v WHERE v.product_id = p.id AND v.is_active AND v.price IS NOT NULL)`
let productIds
if (LIKE) {
  productIds = JSON.parse(readFileSync(LIKE, 'utf8')).products
  const ok = await q(`SELECT p.id FROM products p WHERE p.id = ANY($1::text[]) AND ${HOUSE_PRODUCT}`, [productIds])
  if (ok.length !== productIds.length) { console.error('refusing: a product of the --like record is no longer an active house product'); await db.end(); process.exit(2) }
} else {
  const withVariants = await q(`SELECT p.id FROM products p WHERE ${HOUSE_PRODUCT} AND ${priced} > 0 ORDER BY p.created_at, p.id LIMIT 2`)
  const plain = await one(`SELECT p.id FROM products p WHERE ${HOUSE_PRODUCT} AND ${priced} = 0 ORDER BY p.created_at, p.id LIMIT 1`)
  if (withVariants.length < 2 || !plain) { console.error('refusing: this database has too few active house products to buy'); await db.end(); process.exit(2) }
  productIds = [withVariants[0].id, withVariants[1].id, plain.id]
}
record.products = productIds
const [P1, P2, P3] = productIds
const variantOf = async id => (await one('SELECT id FROM product_variants WHERE product_id = $1 AND is_active AND price IS NOT NULL ORDER BY created_at, id LIMIT 1', [id])).id
const V1 = await variantOf(P1)
const V2 = await variantOf(P2)

state = {
  orders: [], profiles: [], couponMade: false,
  products: await q(`SELECT id, stock, to_char(updated_at, 'YYYY-MM-DD HH24:MI:SS.US') AS updated_at FROM products WHERE id = ANY($1::text[])`, [productIds]),
  counters: await q(`SELECT prefix, next_value, to_char(updated_at, 'YYYY-MM-DD HH24:MI:SS.US') AS updated_at FROM order_code_counters`),
  tokens: (await q('SELECT id FROM pathao_tokens')).map(r => r.id),
  settings: {},
  logistics: (await q('SELECT row_to_json(l) AS r FROM logistics_settings l ORDER BY provider')).map(r => r.r),
}
for (const k of Object.keys(SETTINGS)) state.settings[k] = await setting(k)
// A Hello Service row may be there too; it is captured, pointed at the fake and restored like the others.
if (!['PATHAO', 'PICKNDROP'].every(p => state.logistics.some(r => r.provider === p))) { console.error('refusing: expected the Pick & Drop and Pathao rows in logistics_settings'); state = null; await finish(2) }
await saveNote()

// --helloservice: the platform's Hello Service row on, with FAKE keys, a pickup shop and parcel
// type, and a webhook secret made for this run (an existing row is restored from the note, a
// row made here is deleted). Its base URL is set to the fake below with the others.
let hsnSecret = null
if (HSN || QUOTE) {
  hsnSecret = randomBytes(32).toString('hex')
  know(hsnSecret, 'hsn-webhook-secret')
  // --quote prices Hello Service, so it pins the rates to the defaults.
  const extra = JSON.stringify({ shopId: 9100, parcelTypeId: 1, serviceType: 1, ...(QUOTE ? { valleyRate: 75, outsideRate: 150 } : {}) })
  if (state.logistics.some(r => r.provider === 'HELLOSERVICE')) {
    await db.query(`UPDATE logistics_settings SET is_active = true, api_key = 'FAKE-CHARTEST-KEY', api_secret = 'FAKE-CHARTEST-SECRET', webhook_secret = $1,
                    extra = COALESCE(extra, '{}'::jsonb) || $2::jsonb, updated_at = now() WHERE provider = 'HELLOSERVICE'`, [hsnSecret, extra])
  } else {
    state.hsnRowMade = true
    await saveNote()
    await db.query(`INSERT INTO logistics_settings (id, provider, is_active, is_mock, api_key, api_secret, webhook_secret, extra, base_url, updated_at)
                    VALUES ($1, 'HELLOSERVICE', true, false, 'FAKE-CHARTEST-KEY', 'FAKE-CHARTEST-SECRET', $2, $3::jsonb, $4, now())`, [randomUUID(), hsnSecret, extra, FAKE])
  }
}

// --quote: the fake's two Hello Service cities, made here and deleted at the end. Added before the
// wait below, so the app's 60 second city cache cannot hold a list without them.
const FAKE_CITIES = [
  { id: 9001, name: 'FAKE-KALANKI', nearby: 'FAKE CHOWK, FAKE BUSPARK', inValley: true },
  { id: 9002, name: 'FAKE-POKHARA', nearby: null, inValley: false },
]
if (QUOTE) {
  const taken = await q('SELECT id FROM hsn_cities WHERE id = ANY($1::int[])', [FAKE_CITIES.map(c => c.id)])
  if (taken.length) { console.error(`refusing: hsn_cities already has ${taken.map(r => r.id).join(', ')}, which this run did not make`); await finish(2) }
  state.hsnCitiesMade = FAKE_CITIES.map(c => c.id)
  await saveNote()
  for (const c of FAKE_CITIES) {
    await db.query(`INSERT INTO hsn_cities (id, name, nearby_locations, in_valley, in_valley_manual, is_active, synced_at) VALUES ($1, $2, $3, $4, false, true, now())`,
      [c.id, c.name, c.nearby, c.inValley])
  }
}

// Quiet: the WhatsApp token set aside, the two mail settings at a test address.
await park(db, PARKED)
for (const [key, value] of Object.entries(SETTINGS)) await putSetting(key, value)
const refusal = quietRefusal({ env: process.env, settingKeys: (await q('SELECT key FROM app_settings')).map(r => r.key), keys: PARKED })
if (refusal !== null) { console.error(`refusing to place orders: ${refusal}`); await finish(2) }

// The courier rows at the fake, the app's caches emptied, then its own 30 second caches waited out.
await db.query('UPDATE logistics_settings SET base_url = $1', [FAKE])
await bustCourierCaches()
await clearFake()
console.log('waiting 31 seconds for the app to forget its cached settings...')
await sleep(31_000)
if (!(await pointedAtFake())) { console.error('refusing: a courier row does not point at 127.0.0.1'); await finish(2) }

// Customers, a coupon, store credit.
async function customer(label) {
  const p = { id: randomUUID(), email: `chartest-${label}@example.invalid`, role: 'CUSTOMER', name: `Chartest ${label}`, phone: '9800000009' }
  await db.query(`INSERT INTO profiles (id, email, name, phone, role, created_at, updated_at) VALUES ($1, $2, $3, $4, 'CUSTOMER', now(), now())`, [p.id, p.email, p.name, p.phone])
  state.profiles.push(p.id)
  know(p.id, `customer-${label}`)
  await saveNote()
  return { ...p, token: await tokenFor(p) }
}
const buyer = await customer('buyer')
const app = await customer('app')
if (await one('SELECT 1 FROM coupons WHERE code = $1', [COUPON])) { console.error(`refusing: a coupon ${COUPON} exists that this run did not make`); await finish(2) }
await db.query(`INSERT INTO coupons (id, code, type, value, used_count, is_active, scope, category_ids, product_ids, created_at, updated_at)
                VALUES ($1, $2, 'FIXED', 50, 0, true, 'ALL', '{}', '{}', now(), now())`, [randomUUID(), COUPON])
state.couponMade = true
await saveNote()
const walletId = randomUUID()
know(walletId, 'wallet')
await db.query('INSERT INTO store_credits (id, user_id, balance, created_at, updated_at) VALUES ($1, $2, 500, now(), now())', [walletId, buyer.id])
await db.query(`INSERT INTO store_credit_transactions (id, credit_id, amount, balance_after, type, reason, created_at) VALUES ($1, $2, 500, 500, 'GRANT', 'Chartest grant', now())`, [randomUUID(), walletId])

// The dev server compiles a route on its first request: one harmless request each, before recording.
const warm = async (method, path, opts) => { await call(method, path, opts).catch(() => {}) }
await warm('POST', '/api/orders', { body: {} })
await warm('POST', '/api/shipping/coverage', { body: { district: 'Kathmandu' } })
if (DELIVERY) {
  await warm('POST', '/api/shipping/estimate', { body: { address: 'x', city: 'Kathmandu', subtotal: 100, isCodActive: true } })
  await warm('GET', '/api/admin/orders/chartest-none/assign-delivery?provider=PATHAO', { cookie: adminToken })
  await warm('POST', '/api/admin/orders/chartest-none/assign-delivery', { cookie: adminToken, body: { type: 'PATHAO' } })
  await warm('POST', '/api/admin/orders/chartest-none/cancel-delivery', { cookie: adminToken, body: {} })
  await warm('POST', '/api/admin/orders/chartest-none/delivery-charge', { cookie: adminToken, body: {} })
}
if (HSN) {
  await warm('POST', '/api/admin/orders/chartest-none/assign-delivery', { cookie: adminToken, body: { provider: 'HELLOSERVICE' } })
  await warm('POST', '/api/webhooks/helloservice/chartest-none', { body: {} })
  await warm('GET', '/api/cron/delivery-status')
}
if (LIFE) {
  await warm('GET', '/api/admin/orders/chartest-none', { cookie: adminToken })
  await warm('GET', '/api/admin/orders/chartest-none/assign-delivery?provider=PICKNDROP', { cookie: adminToken })
  await warm('POST', '/api/admin/orders/chartest-none/cancel-delivery', { cookie: adminToken, body: {} })
  await warm('POST', '/api/account/orders/chartest-none/cancel', { cookie: buyer.token, body: {} })
  await warm('POST', '/api/webhooks/pickndrop', { body: {} })
  await warm('GET', '/api/payment/verify')
}
if (QUOTE) await warm('POST', '/api/shipping/quote', { body: {} })
if (DELIVERY || QUOTE) {
  // The warm-up requests filled the app's rate and token caches: empty them, so that every step
  // starts from the same place and a record does not depend on what was asked before it.
  await db.query('DELETE FROM pathao_tokens WHERE NOT (id = ANY($1::text[]))', [state.tokens])
  await bustCourierCaches()
}
await clearFake()

// The server's own prices for a cart: a request with an impossible subtotal is refused with them,
// before anything is written.
async function serverPrices(items) {
  const r = await call('POST', '/api/orders', { body: { items, subtotal: -999999, deliveryCharge: 150, paymentMethod: 'COD', name: 'x', phone: '9800000000', address: 'x', city: 'Kathmandu' } })
  if (r.status !== 409 || r.json?.code !== 'PRICE_CHANGED') throw new Error(`could not read the server's prices: ${r.status} ${r.text.slice(0, 200)}`)
  return r.json
}
async function cart(lines) {
  const p = await serverPrices(lines)
  const items = lines.map((l, i) => ({ ...l, price: p.items[i].price }))
  return { items, subtotal: p.subtotal }
}

const ADDRESS = {
  address: 'Chartest street 1', house: '12', road: 'Chartest road', city: 'Kathmandu',
  province: 'Bagmati', district: 'Kathmandu', municipality: 'Kathmandu', ward: '10', tole: 'Baneshwor', landmark: 'Near the test tree',
}
const PLACED = ['order-confirmed', 'admin-new-order']
const GUEST_MAIL = 'chartest-guest@example.invalid'

// ── The checkout scenarios ──────────────────────────────────────────────────
async function checkout() {
  const one1 = await cart([{ id: P3, quantity: 1 }])
  const guestOne = {
    ...one1, ...ADDRESS, deliveryCharge: 150, paymentMethod: 'COD', shippingOption: 'Pick & Drop', shippingProvider: 'PICKNDROP',
    name: 'Chartest Guest', phone: '9800000001', email: GUEST_MAIL,
  }
  await step('1 guest, cash on delivery, one product', PLACED, () => call('POST', '/api/orders', { body: guestOne }))

  const two = await cart([{ id: P1, quantity: 1, variantId: V1 }, { id: P2, quantity: 2, variantId: V2 }])
  await step('2 guest, two products, a variant, a delivery option from coverage', ['admin-new-order'], async () => {
    const cov = await call('POST', '/api/shipping/coverage', { body: { ...ADDRESS, subtotal: two.subtotal } })
    const option = (cov.json?.options ?? []).find(o => o.provider === 'PICKNDROP')
    if (!option) throw new Error(`coverage offered no Pick & Drop option: ${cov.text.slice(0, 200)}`)
    const r = await call('POST', '/api/orders', { body: {
      ...two, ...ADDRESS, deliveryCharge: option.charge, paymentMethod: 'COD', shippingOption: option.name, shippingProvider: 'PICKNDROP',
      name: 'Chartest Guest Two', phone: '9800000002',
    } })
    return { ...r, extra: { coverage: { status: cov.status, keys: keysOf(cov), options: cov.json?.options ?? null } } }
  })

  const three = await cart([{ id: P3, quantity: 2 }])
  await step('3 signed in, cash on delivery, the coupon and part store credit', PLACED, () => call('POST', '/api/orders', { cookie: buyer.token, body: {
    ...three, ...ADDRESS, deliveryCharge: 150, paymentMethod: 'COD', shippingOption: 'Pick & Drop', shippingProvider: 'PICKNDROP',
    name: buyer.name, phone: '9800000003', email: buyer.email, couponCode: COUPON, storeCreditAmount: 100,
  } }), { wallet: buyer.id })

  await step('4 signed in, eSewa', PLACED, () => call('POST', '/api/orders', { cookie: buyer.token, body: {
    ...one1, ...ADDRESS, deliveryCharge: 150, paymentMethod: 'ESEWA', shippingOption: 'Pick & Drop', shippingProvider: 'PICKNDROP',
    name: buyer.name, phone: '9800000003', email: buyer.email,
  } }), { wallet: buyer.id })

  await step('5 a subtotal Rs 5 too low', [], () => call('POST', '/api/orders', { body: { ...guestOne, subtotal: one1.subtotal - 5 } }))

  await step('6 a delivery charge under the floor', [], () => call('POST', '/api/orders', { body: { ...guestOne, deliveryCharge: 0 } }))

  await step('7 the customer app', PLACED, () => call('POST', '/api/orders', { bearer: app.token, body: {
    items: one1.items.map(({ id, quantity, price }) => ({ id, quantity, price })), subtotal: one1.subtotal,
    deliveryCharge: 160, paymentMethod: 'COD', shippingOption: 'Same Day Delivery', shippingProvider: 'PATHAO',
    name: app.name, phone: '9800000004', address: ADDRESS.address, city: ADDRESS.city, lat: 27.7, lng: 85.32,
  } }))

  const checkoutKey = randomUUID()
  know(checkoutKey, 'checkout-key')
  await step('8 scenario 1 with split: 1 and a checkout key', PLACED, () => call('POST', '/api/orders', { body: { ...guestOne, split: 1, checkoutKey } }))

  // Low stock: the product is left one above the threshold (5, the default), and one is bought.
  const threshold = Number(await setting('LOW_STOCK_THRESHOLD') ?? 5) || 5
  await db.query('UPDATE products SET stock = $2 WHERE id = $1', [P3, threshold + 1])
  await step('9 an order that takes a product to its low-stock level', [...PLACED, 'low-stock'], () => call('POST', '/api/orders', { body: guestOne }))
  const snap = state.products.find(p => p.id === P3)
  await db.query('UPDATE products SET stock = $2 WHERE id = $1', [P3, snap.stock])

  await step('10 a guest who asks for an account', PLACED, async () => {
    const r = await call('POST', '/api/orders', { body: { ...guestOne, email: SIGNUP, createAccount: true } })
    const profile = await one('SELECT row_to_json(p) AS r FROM profiles p WHERE email = $1', [SIGNUP])
    if (profile) { state.profiles.push(profile.r.id); know(profile.r.id, 'signup-profile'); await saveNote() }
    const addresses = profile ? (await q('SELECT row_to_json(a) AS r FROM addresses a WHERE user_id = $1 ORDER BY id', [profile.r.id])).map(x => x.r) : []
    let token = null
    if (typeof r.json?.magicLinkToken === 'string') {
      token = JSON.parse(Buffer.from(r.json.magicLinkToken.split('.')[1], 'base64url').toString('utf8'))
      for (const k of ['iat', 'exp']) if (k in token) token[k] = '<time>'
    }
    return { ...r, extra: { profile: profile?.r ?? null, addresses, signInToken: token } }
  })
}

// ── The life of a house order ───────────────────────────────────────────────
async function life() {
  const c = await cart([{ id: P3, quantity: 1 }])
  const body = {
    ...c, ...ADDRESS, deliveryCharge: 150, paymentMethod: 'COD', shippingOption: 'Pick & Drop', shippingProvider: 'PICKNDROP',
    name: buyer.name, phone: '9800000005', email: buyer.email,
  }
  const place = async label => (await step(label, PLACED, () => call('POST', '/api/orders', { cookie: buyer.token, body }))).created[0]

  const first = await place('life 1: place the first order')
  for (const status of ['CONFIRMED', 'SHIPPED', 'DELIVERED']) {
    const mails = status === 'CONFIRMED' ? [] : ['shipment-update']
    await step(`life 1: the admin sets ${status}`, mails, () => call('PATCH', `/api/admin/orders/${first}`, { cookie: adminToken, body: { status } }),
      { orders: [first], loyaltyUser: buyer.id, settleMs: 1500 })
  }

  const second = await place('life 2: place the second order')
  let option = null
  await step('life 2: delivery rates from Pick & Drop', [], async () => {
    const r = await call('GET', `/api/admin/orders/${second}/assign-delivery?provider=PICKNDROP&fresh=1`, { cookie: adminToken })
    option = r.json?.options?.[0] ?? null
    return r
  }, { orders: [second] })
  await step('life 2: assign Pick & Drop', [], () => call('POST', `/api/admin/orders/${second}/assign-delivery`, { cookie: adminToken, body: {
    type: 'PICKNDROP', deliveryCharge: option?.charge ?? 150, destinationBranch: option?.meta?.destinationBranch,
  } }), { orders: [second], settleMs: 1500 })
  await step('life 2: a Pick & Drop webhook for its tracking id', [], () => call('POST', '/api/webhooks/pickndrop', { body: {
    tracking_number: 'FAKE-PND-0001', status: 'package_pickup_assigned', comments: 'Chartest event',
  } }), { orders: [second], settleMs: 1000 })
  await step('life 2: cancel the delivery', [], () => call('POST', `/api/admin/orders/${second}/cancel-delivery`, { cookie: adminToken, body: {} }),
    { orders: [second], settleMs: 1000 })

  const third = await place('life 3: place the third order')
  await step('life 3: the customer cancels it', [], () => call('POST', `/api/account/orders/${third}/cancel`, { cookie: buyer.token, body: { reason: 'Chartest cancel' } }),
    { orders: [third], settleMs: 2500 })

  await step('life 4: the admin reads the first order', [], () => call('GET', `/api/admin/orders/${first}`, { cookie: adminToken }), { orders: [first] })

  // Payment callbacks: only the exits that answer before any gateway call. A correctly signed eSewa
  // callback asks eSewa's status API, and any Khalti pidx asks Khalti's lookup, so neither is sent.
  const tampered = Buffer.from(JSON.stringify({
    transaction_uuid: 'chartest-unknown-reference', total_amount: '100', status: 'COMPLETE', transaction_code: 'X',
    signed_field_names: 'transaction_uuid,total_amount,status', signature: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  })).toString('base64')
  await step('life 5: payment callback, eSewa, an unknown reference', [], () => call('GET', `/api/payment/verify?method=esewa&data=${encodeURIComponent(tampered)}`))
  await step('life 5: payment callback, Khalti, a house order not awaiting payment', [], () => call('GET', `/api/payment/verify?method=khalti&pidx=chartest-pidx&status=${encodeURIComponent('User canceled')}&purchase_order_id=${first}`), { orders: [first] })
  await step('life 5: payment callback, an id that is not an order', [], () => call('GET', '/api/payment/verify?method=subscription&id=chartest-not-an-order'))
}

// ── Delivery: what the shipping routes and the courier routes answer today ───
async function delivery() {
  // Coverage and estimate: the whole JSON answer is recorded. The charges come from the code and the
  // fake courier, so they are the same every run.
  const coverage = (name, body) => step(name, [], () => call('POST', '/api/shipping/coverage', { body }))
  await coverage('delivery 1: coverage, a valley address', { ...ADDRESS, subtotal: 600 })
  await coverage('delivery 2: coverage, an address outside the valley', {
    province: 'Gandaki', district: 'Kaski', municipality: 'Pokhara', ward: '5', street: 'Chartest lake road', tole: 'Lakeside', landmark: 'Near the test lake', subtotal: 600,
  })
  await coverage('delivery 3: coverage, a remote district', {
    province: 'Karnali', district: 'Humla', municipality: 'Simkot', ward: '1', street: 'Chartest hill road', subtotal: 600,
  })
  await step('delivery 4: estimate, Kathmandu', [], () => call('POST', '/api/shipping/estimate', { body: { address: 'Chartest street 1', city: 'Kathmandu', subtotal: 600, isCodActive: true } }))
  await step('delivery 5: estimate, Pokhara', [], () => call('POST', '/api/shipping/estimate', { body: { address: 'Chartest lake road', city: 'Pokhara', subtotal: 600, isCodActive: true } }))

  // No partner active: both rows off through the settings route (which also empties the app's
  // caches), then back on. The rows are put back from the note on any exit.
  await setActive(false)
  await coverage('delivery 6: coverage with no partner active, a valley address', { ...ADDRESS, subtotal: 600 })
  await coverage('delivery 7: coverage with no partner active, a remote district', { province: 'Karnali', district: 'Humla', subtotal: 600 })
  await setActive(true)

  const c = await cart([{ id: P3, quantity: 1 }])
  const body = {
    ...c, ...ADDRESS, deliveryCharge: 150, paymentMethod: 'COD', shippingOption: 'Pick & Drop', shippingProvider: 'PICKNDROP',
    name: buyer.name, phone: '9800000005', email: buyer.email,
  }
  const place = async label => (await step(label, PLACED, () => call('POST', '/api/orders', { cookie: buyer.token, body }))).created[0]
  const adminOrder = path => `/api/admin/orders/${path}`

  const pnd = await place('delivery 8: place an order for Pick & Drop')
  let option = null
  await step('delivery 9: GET assign-delivery, Pick & Drop', [], async () => {
    const r = await call('GET', `${adminOrder(pnd)}/assign-delivery?provider=PICKNDROP&fresh=1`, { cookie: adminToken })
    option = r.json?.options?.[0] ?? null
    return r
  }, { orders: [pnd] })
  await step('delivery 10: POST assign-delivery, Pick & Drop', [], () => call('POST', `${adminOrder(pnd)}/assign-delivery`, { cookie: adminToken, body: {
    type: 'PICKNDROP', deliveryCharge: option?.charge ?? 150, destinationBranch: option?.meta?.destinationBranch,
  } }), { orders: [pnd], settleMs: 1500 })
  await step('delivery 11: cancel-delivery, Pick & Drop', [], () => call('POST', `${adminOrder(pnd)}/cancel-delivery`, { cookie: adminToken, body: {} }), { orders: [pnd], settleMs: 1000 })

  const pathao = await place('delivery 12: place an order for Pathao')
  let estimate = null
  await step('delivery 13: GET assign-delivery, Pathao', [], async () => {
    const r = await call('GET', `${adminOrder(pathao)}/assign-delivery?provider=PATHAO`, { cookie: adminToken })
    estimate = r.json?.data ?? null
    return r
  }, { orders: [pathao] })
  await step('delivery 14: POST assign-delivery, Pathao', [], () => call('POST', `${adminOrder(pathao)}/assign-delivery`, { cookie: adminToken, body: {
    type: 'PATHAO', sid: estimate?.sid, serviceOptionId: estimate?.service_options?.[0]?.id, deliveryCharge: estimate?.service_options?.[0]?.charge ?? 150,
  } }), { orders: [pathao], settleMs: 1500 })
  await step('delivery 15: cancel-delivery, Pathao', [], () => call('POST', `${adminOrder(pathao)}/cancel-delivery`, { cookie: adminToken, body: {} }), { orders: [pathao], settleMs: 1000 })

  // The new request format books through the delivery registry and leaves what the customer
  // pays alone (spec section 8); the partner's charge is saved in carrier_charge.
  const pndNew = await place('delivery 16: place an order for a new-format Pick & Drop booking')
  await step('delivery 17: POST assign-delivery, new format, Pick & Drop', ['delivery-dispatched'], () => call('POST', `${adminOrder(pndNew)}/assign-delivery`, { cookie: adminToken, body: {
    provider: 'PICKNDROP', notes: 'Chartest new format',
  } }), { orders: [pndNew], settleMs: 1500 })
  await step('delivery 18: cancel-delivery after a new-format Pick & Drop booking', [], () => call('POST', `${adminOrder(pndNew)}/cancel-delivery`, { cookie: adminToken, body: {} }), { orders: [pndNew], settleMs: 1000 })

  const pathaoNew = await place('delivery 19: place an order for a new-format Pathao booking')
  await step('delivery 20: POST assign-delivery, new format, Pathao', ['delivery-dispatched'], () => call('POST', `${adminOrder(pathaoNew)}/assign-delivery`, { cookie: adminToken, body: {
    provider: 'PATHAO', optionId: `pathao-${estimate?.service_options?.[1]?.id ?? estimate?.service_options?.[0]?.id}`,
  } }), { orders: [pathaoNew], settleMs: 1500 })
  await step('delivery 21: cancel-delivery after a new-format Pathao booking', [], () => call('POST', `${adminOrder(pathaoNew)}/cancel-delivery`, { cookie: adminToken, body: {} }), { orders: [pathaoNew], settleMs: 1000 })

  // The explicit way staff change what the customer pays.
  await step("delivery 22: change the customer's delivery charge", [], () => call('POST', `${adminOrder(pathaoNew)}/delivery-charge`, { cookie: adminToken, body: {
    deliveryCharge: 200, reason: 'Chartest charge change',
  } }), { orders: [pathaoNew] })
  await step("delivery 23: change the customer's delivery charge, a negative charge and no reason", [], () => call('POST', `${adminOrder(pathaoNew)}/delivery-charge`, { cookie: adminToken, body: {
    deliveryCharge: -5,
  } }), { orders: [pathaoNew] })
}

// ── Hello Service: booking, its webhook and the re-check cron ────────────────
async function helloService() {
  const c = await cart([{ id: P3, quantity: 1 }])
  const body = {
    ...c, ...ADDRESS, deliveryCharge: 150, paymentMethod: 'COD', shippingOption: 'Pick & Drop', shippingProvider: 'PICKNDROP',
    name: buyer.name, phone: '9800000005', email: buyer.email,
  }
  const place = async label => (await step(label, PLACED, () => call('POST', '/api/orders', { cookie: buyer.token, body }))).created[0]
  const dest = { text: 'Chartest street 1', inValley: true, hsn: { cityId: 9001, cityName: 'FAKE-KALANKI' } }
  const book = (label, id) => step(label, ['delivery-dispatched'], () => call('POST', `/api/admin/orders/${id}/assign-delivery`, { cookie: adminToken, body: {
    provider: 'HELLOSERVICE', dest, notes: 'Chartest Hello Service',
  } }), { orders: [id], settleMs: 1500 })
  const hook = (path, payload) => call('POST', `/api/webhooks/helloservice/${path}`, { body: payload })
  const statusPost = status => ({ event: 'parcel.status.updated', timestamp: '2026-12-07T08:00:00+00:00', parcel: { tracking_id: 'HSFAKE0001', status, status_name: status, merchant_order_id: 'CHARTEST' } })
  const fakeSays = async status => {
    const r = await fetch(`${FAKE}/_hsn-status`, { method: 'POST', body: JSON.stringify({ HSFAKE0001: status }) })
    if (!r.ok) throw new Error(`the fake courier does not take /_hsn-status (${r.status}): restart it from this checkout`)
  }

  try {
    const first = await place('hsn 1: place an order for Hello Service')
    await book('hsn 2: POST assign-delivery, new format, Hello Service', first)
    // The post says delivered, bulk-status says picked_up: bulk-status wins.
    await fakeSays('picked_up')
    await step('hsn 3: status webhook, bulk-status answers picked_up', [], () => hook(hsnSecret, statusPost('delivered')), { orders: [first], settleMs: 1000 })
    await step('hsn 4: the same status again', [], () => hook(hsnSecret, statusPost('picked_up')), { orders: [first], settleMs: 500 })
    await step('hsn 4a: public tracking reads Hello Service', [], async () => {
      const r = await call('GET', `/api/orders/track?id=${first}`)
      return { ...r, json: { carrier: r.json?.carrier ?? null } }
    }, { orders: [first] })
    await fakeSays('delivered')
    await step('hsn 5: status webhook, bulk-status answers delivered', ['shipment-update', 'payment-receipt'], () => hook(hsnSecret, statusPost('delivered')), { orders: [first], settleMs: 1500 })
    await step('hsn 6: a staff comment', [], () => hook(hsnSecret, { event: 'parcel.comment.added', timestamp: '2026-12-07T09:00:00+00:00', parcel: {
      tracking_id: 'HSFAKE0001', comment: 'Chartest comment', commented_by: 'Staff', merchant_order_id: 'CHARTEST' } }), { orders: [first] })

    // The fake answers HSFAKE0001 for every booking: the delivered order is moved off that id so
    // the second booking is the only order carrying it.
    await db.query(`UPDATE orders SET carrier_tracking_id = 'HSFAKE-DONE-1' WHERE id = $1`, [first])
    const second = await place('hsn 7: place a second order for Hello Service')
    await book('hsn 8: POST assign-delivery, new format, Hello Service, the second order', second)
    await fakeSays('returned')
    await step('hsn 9: status webhook, bulk-status answers returned', [], () => hook(hsnSecret, statusPost('returned')), { orders: [second], settleMs: 1000 })

    await step('hsn 10: a secret that matches no account', [], () => hook('f'.repeat(64), statusPost('delivered')), { orders: [second] })
    await step('hsn 11: the setup test post', [], () => hook(hsnSecret, { test: true }))
    await step('hsn 12: an unknown tracking id', [], () => hook(hsnSecret, { ...statusPost('delivered'), parcel: { tracking_id: 'HSFAKE9999', status: 'delivered' } }))

    // The cron: the second order's logs are made 7 hours old so it is due; bulk-status answers
    // in-transit. Left out when any other house order is due (the cron would ask about it).
    const cron = (process.env.CRON_SECRET ?? '').trim()
    const others = await one(`SELECT count(*)::int AS n FROM orders WHERE shop_id IS NULL AND carrier_tracking_id IS NOT NULL
      AND status IN ('CONFIRMED', 'PROCESSING', 'SHIPPED') AND shipping_provider IN ('PICKNDROP', 'HELLOSERVICE') AND NOT (id = ANY($1::text[]))`, [state.orders])
    if (!cron) console.log('hsn 13: left out (no CRON_SECRET in .env.local)')
    else if (others.n > 0) console.log(`hsn 13: left out (${others.n} other house order(s) are due for a re-check)`)
    else {
      await db.query(`UPDATE order_status_logs SET created_at = created_at - interval '7 hours' WHERE order_id = $1`, [second])
      await fakeSays('in-transit')
      await step('hsn 13: the delivery-status cron', [], () => call('GET', '/api/cron/delivery-status', { bearer: cron }), { orders: [second], settleMs: 1000 })
    }
  } finally {
    await fetch(`${FAKE}/_hsn-status`, { method: 'DELETE' }).catch(() => {})
  }
}

// ── The quote endpoint: valley, outside, nothing matched, Pick & Drop down ──────
/** A token as its payload without the expiry (which changes every run), and whether it is signed. */
function openToken(token) {
  const [body, sig] = typeof token === 'string' ? token.split('.') : []
  if (!body || !sig) return { signed: false }
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
  delete payload.exp
  return { signed: true, payload }
}

async function quote() {
  const items = [{ productId: P3, quantity: 1 }]
  const ask = (name, body) => step(name, [], async () => {
    const r = await call('POST', '/api/shipping/quote', { body: { phone: '9800000005', name: buyer.name, items, ...body } })
    if (Array.isArray(r.json?.options)) r.json.options = r.json.options.map(o => ({ ...o, token: openToken(o.token) }))
    return r
  })
  await ask('quote 1: a valley address', { address: 'Fake Kalanki, Kathmandu' })
  await ask('quote 2: an address outside the valley', { address: 'Fake Pokhara, Lakeside, Kaski' })
  await ask('quote 3: an address that matches nothing', { address: 'ghar ko najik' })
  // Pick & Drop's rate call answers 500; the rate cached by step 1 is emptied first.
  await bustCourierCaches()
  const down = await fetch(`${FAKE}/_pnd-fail`, { method: 'POST' })
  if (!down.ok) throw new Error(`the fake courier does not take /_pnd-fail (${down.status}): restart it from this checkout`)
  try {
    await ask('quote 4: Pick & Drop down, a valley address', { address: 'Fake Kalanki, Kathmandu' })
  } finally {
    await fetch(`${FAKE}/_pnd-fail`, { method: 'DELETE' }).catch(() => {})
  }
  await ask('quote 5: a mobile number that is not one', { phone: '12345', address: 'Fake Kalanki, Kathmandu' })
  await ask('quote 6: an unknown product', { address: 'Fake Kalanki, Kathmandu', items: [{ productId: 'chartest-none', quantity: 1 }] })

  // /api/orders with the token (Task 12). The order body names its own charge, partner, option and
  // city on purpose: the token's must win. The Hello Service option, never Express (time-dependent).
  const address = 'Fake Kalanki, Kathmandu'
  const quoteAnswer = await call('POST', '/api/shipping/quote', { body: { phone: '9800000005', name: buyer.name, items, address } })
  const option = (quoteAnswer.json?.options ?? []).find(o => o.provider === 'HELLOSERVICE')
  if (!option) throw new Error(`the quote offered no Hello Service option: ${quoteAnswer.status} ${quoteAnswer.text.slice(0, 200)}`)
  const c = await cart([{ id: P3, quantity: 1 }])
  const order = {
    ...c, address, city: 'Chartest typed city', deliveryCharge: 1, shippingProvider: 'PATHAO', shippingOption: 'Chartest option',
    paymentMethod: 'COD', name: buyer.name, phone: '9800000005', email: buyer.email,
  }
  const chosen = { option: { ...option, token: openToken(option.token) } }
  await step('quote 7: an order with a valid token', PLACED, async () => ({
    ...(await call('POST', '/api/orders', { cookie: buyer.token, body: { ...order, quoteToken: option.token } })), extra: chosen,
  }))
  const sig = option.token.slice(-1)
  await step('quote 8: an order with a tampered token', [], () => call('POST', '/api/orders', { cookie: buyer.token, body: {
    ...order, quoteToken: option.token.slice(0, -1) + (sig === 'A' ? 'B' : 'A'),
  } }))
  // The right subtotal for the larger cart, so only the token can refuse it.
  const bigger = await cart([{ id: P3, quantity: 1 }, { id: P1, quantity: 1, variantId: V1 }])
  await step('quote 9: the token used with an extra item', [], () => call('POST', '/api/orders', { cookie: buyer.token, body: {
    ...order, ...bigger, quoteToken: option.token,
  } }))
  await step('quote 10: an old-format order, no token', PLACED, () => call('POST', '/api/orders', { cookie: buyer.token, body: {
    ...order, city: 'Kathmandu', deliveryCharge: 150, shippingProvider: 'PICKNDROP', shippingOption: 'Pick & Drop',
  } }))

  // A cart over the free-delivery threshold: the partner's charge and what the customer pays differ
  // (charge 75, finalCharge 0), so the order shows which of the two went where.
  const threshold = parseInt(await setting('FREE_DELIVERY_THRESHOLD') ?? '5000', 10) || 5000
  const qty = Math.ceil(threshold / c.items[0].price)
  await db.query('UPDATE products SET stock = $2 WHERE id = $1', [P3, qty + 10])
  try {
    const bigItems = [{ productId: P3, quantity: qty }]
    const bigAnswer = await call('POST', '/api/shipping/quote', { body: { phone: '9800000005', name: buyer.name, items: bigItems, address } })
    const free = (bigAnswer.json?.options ?? []).find(o => o.provider === 'HELLOSERVICE')
    if (!free) throw new Error(`the quote offered no Hello Service option for the big cart: ${bigAnswer.status} ${bigAnswer.text.slice(0, 200)}`)
    const big = await cart([{ id: P3, quantity: qty }])
    await step('quote 11: an order with a valid token over the free-delivery threshold', PLACED, async () => ({
      ...(await call('POST', '/api/orders', { cookie: buyer.token, body: { ...order, ...big, quoteToken: free.token } })),
      extra: { option: { ...free, token: openToken(free.token) } },
    }))
  } finally {
    const snap = state.products.find(p => p.id === P3)
    await db.query('UPDATE products SET stock = $2 WHERE id = $1', [P3, snap.stock])
  }
}

/** Turns both courier rows on or off through the settings route, which also empties the app's caches. */
async function setActive(on) {
  if (!(await pointedAtFake())) throw new Error('the courier rows do not point at the fake courier')
  for (const row of state.logistics) {
    const r = await call('PATCH', '/api/admin/logistics', { body: { provider: row.provider, isActive: on && row.is_active }, cookie: adminToken })
    if (r.status !== 200) throw new Error(`the logistics settings route answered ${r.status} for ${row.provider}`)
  }
  await sleep(500)
}

// ── Run ─────────────────────────────────────────────────────────────────────
let code = 0
try {
  if (DELIVERY) await delivery()
  else if (HSN) await helloService()
  else if (QUOTE) await quote()
  else if (LIFE) await life()
  else await checkout()
  const missing = missingMails(record)
  writeFileSync(OUT, JSON.stringify(normalize(record), null, 2))
  console.log(`recorded ${record.scenarios.length} steps to ${OUT}`)
  if (missing.length) {
    for (const m of missing) console.error(m)
    console.error('the run failed by itself: a step that must send a mail captured none (was the dev server started with EMAIL_CAPTURE_DIR?)')
    code = 1
  }
} catch (err) {
  console.error(err)
  code = 1
}
await finish(code)
