/**
 * Selling for the seed shops of seed-catalog.mjs, so the vendor panel, the admin pages and the
 * customer's seller checkout can be seen and checked on a developer's local database.
 *
 *   node scripts/vendor/seed-selling.mjs [--base http://localhost:3000]   create what is missing
 *   node scripts/vendor/seed-selling.mjs --remove                          delete it all again
 *
 * Needs seed-catalog.mjs to have run (and selling-setup.mjs for the CHECKs and the trigger). It
 * refuses to run anywhere but a developer machine with a local database (local-only.mjs).
 *
 * What it makes, all invented:
 *   - SEED Vendor One: an approved top-up of Rs 5,000, written through moveCredit like the admin's
 *     approval, and one pending top-up with a one-pixel PNG as its slip (under private-uploads/).
 *   - seed-gadget-house (Kathmandu, Rs 100 inside / Rs 180 elsewhere, free over Rs 3,000) and
 *     seed-kitchen-corner (Kaski, Rs 120 / Rs 200) selling; SEED Vendor Two with an account at
 *     zero; seed-unlisted not selling.
 *   - One category rate of 8%, on the first category of the seed products.
 *   - One website order of seed-gadget-house in each stage, for seed-buyer-*@example.invalid guests
 *     with phones 98000000xx, each with its hold, and its charge or release once it ended.
 *   - The admin's courier list: SEEDEX (tracking page https://track.example.invalid/{tracking}) and
 *     SEEDPOST (no tracking page).
 *   - The four sponsored slots, on sale at their default prices and capacities (only those that do
 *     not exist yet). This script is the only place slots are ever created without the admin: the
 *     deploy runs no seed, so in production nothing is on sale until the admin says so.
 * It ends by calling the selling tick once (CRON_SECRET), so checkout can be switched on. It never
 * turns either switch on or off.
 *
 * --remove deletes the seed shops' orders (with their items, logs, shipments, vendor rows and day
 * rows), the seed vendors' ledger entries, top-ups (and their slips), withdrawals, rate history
 * and account rows (a restricting key would otherwise hold them against seed-catalog.mjs --remove),
 * the seed vendors' sponsored bookings (with their day rows), puts the category rate, the courier
 * list and the sponsored slots back as they were, and clears the selling columns.
 * Run selling-setup.mjs afterwards to give the vendors their accounts back.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { config } from 'dotenv'
import pg from 'pg'
import { useUtc } from '../daraz/utc.mjs'
import { assertLocalOnly, databaseUrl } from './local-only.mjs'
import { ensureAccount, moveCredit, reconcileAll } from './credit-sql.mjs'
import { SLOT_DEFAULTS } from '../catalog/sponsored.mjs'
import { pngPixel } from './isolation-rules.mjs'
import { orderCommission } from '../../src/lib/vendor-orders/commission.ts'
import { vendorOrderCode, vendorOrderPrefix } from '../../src/lib/vendor-orders/split.ts'

config({ path: '.env.local', quiet: true })

const REMOVE = process.argv.includes('--remove')
const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null)
const BASE = (arg('--base') ?? 'http://localhost:3000').replace(/\/+$/, '')

assertLocalOnly('the selling seeds')

const db = new pg.Client({ connectionString: databaseUrl() })
await db.connect()
await useUtc(db)
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0] ?? null

const UTC = `(now() AT TIME ZONE 'UTC')` // naive timestamps are UTC wall-clock, as Prisma writes them
const MARK = 'SEED_SELLING_STATE' // what the seeds replaced, so --remove can put it back
const PROOFS = join(process.cwd(), 'private-uploads', 'vendor-topups')
const VENDOR = { one: ['SEED Vendor One', 'seed-vendor-one@example.invalid'], two: ['SEED Vendor Two', 'seed-vendor-two@example.invalid'] }
const SELLING = [
  { slug: 'seed-gadget-house', address: 'SEED Shop 1, Test road', district: 'Kathmandu', phone: '9800000201', local: 100, elsewhere: 180, free: 3000 },
  { slug: 'seed-kitchen-corner', address: 'SEED Shop 2, Lake road', district: 'Kaski', phone: '9800000202', local: 120, elsewhere: 200, free: null },
]
const COURIERS = [
  { key: 'SEEDEX', name: 'SEED Express', trackUrl: 'https://track.example.invalid/{tracking}' },
  { key: 'SEEDPOST', name: 'SEED Post', trackUrl: '' },
]
const STAGES = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER', 'DELIVERED', 'RETURNED', 'CANCELLED']
const STATUS = { NEW: 'PENDING', ACCEPTED: 'CONFIRMED', PACKED: 'PROCESSING', HANDED_OVER: 'SHIPPED', DELIVERED: 'DELIVERED', RETURNED: 'CANCELLED', CANCELLED: 'CANCELLED' }
let slipWritten = null // the slip this run wrote, until its row is committed
const SEED_ORDER = stage => `seed-so-${stage.toLowerCase().replace('_', '-')}`

const setting = async key => (await one('SELECT value FROM app_settings WHERE key = $1', [key]))?.value ?? null
const putSetting = (key, value) => db.query(
  `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = now()`, [key, value])
const dropSetting = key => db.query('DELETE FROM app_settings WHERE key = $1', [key])

const onePixelPng = () => pngPixel([255, 255, 255], deflateSync)

async function seedVendors() {
  const ids = {}
  for (const [key, [name, email]] of Object.entries(VENDOR)) {
    const v = await one('SELECT id FROM vendors WHERE name = $1 AND email = $2 AND NOT is_platform', [name, email])
    if (v) ids[key] = v.id
  }
  return ids
}

// ── Remove ──────────────────────────────────────────────────────────────────────────────────────
async function remove() {
  const vendors = Object.values(await seedVendors())
  const shops = (await q(`SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug LIKE 'seed-%' AND NOT v.is_platform`)).map(s => s.id)
  const orders = (await q('SELECT id FROM orders WHERE shop_id = ANY($1::text[])', [shops])).map(o => o.id)
  for (const table of ['order_items', 'order_status_logs', 'notification_logs', 'shop_day_orders', 'shipments']) {
    await db.query(`DELETE FROM ${table} WHERE order_id = ANY($1::text[])`, [orders])
  }
  await db.query('DELETE FROM inventory_logs WHERE reference_id = ANY($1::text[])', [orders])
  await db.query('DELETE FROM vendor_orders WHERE order_id = ANY($1::text[]) OR shop_id = ANY($2::text[])', [orders, shops])
  await db.query('DELETE FROM orders WHERE id = ANY($1::text[])', [orders])
  // The entries are append-only: this transaction alone may delete them (assertLocalOnly ran above).
  await db.query("SET LOCAL balapasa.ledger_cleanup = 'on'")
  const entries = await db.query('DELETE FROM vendor_credit_entries WHERE vendor_id = ANY($1::text[])', [vendors])
  const bookings = await db.query('DELETE FROM sponsored_bookings WHERE vendor_id = ANY($1::text[]) OR shop_id = ANY($2::text[])', [vendors, shops])
  const slips = (await q('SELECT proof_file FROM vendor_top_ups WHERE vendor_id = ANY($1::text[]) AND proof_file IS NOT NULL', [vendors])).map(r => r.proof_file)
  const topUps = await db.query('DELETE FROM vendor_top_ups WHERE vendor_id = ANY($1::text[])', [vendors])
  await db.query('DELETE FROM vendor_withdrawals WHERE vendor_id = ANY($1::text[])', [vendors])
  await db.query(`DELETE FROM commission_changes WHERE scope = 'VENDOR' AND scope_id = ANY($1::text[])`, [vendors])
  await db.query('DELETE FROM vendor_credit_accounts WHERE vendor_id = ANY($1::text[])', [vendors])
  await db.query(
    `UPDATE shops SET selling_since = NULL, pickup_address = NULL, pickup_district = NULL, phone = NULL, delivery_local = NULL,
            delivery_elsewhere = NULL, free_delivery_over = NULL, delivers_to = 'NEPAL', delivery_excluded = '{}'
      WHERE id = ANY($1::text[])`, [shops])
  // What the seeds replaced, put back: the category's rate and the courier list.
  const mark = await setting(MARK)
  if (mark) {
    const { categoryId, categoryBps, courierList, slots } = JSON.parse(mark)
    if (categoryId) {
      if (categoryBps === null) await db.query('DELETE FROM category_commissions WHERE category_id = $1', [categoryId])
      else await db.query('UPDATE category_commissions SET bps = $2 WHERE category_id = $1', [categoryId, categoryBps])
    }
    if (courierList === null) await dropSetting('VENDOR_COURIER_LIST')
    else await putSetting('VENDOR_COURIER_LIST', courierList)
    // The slots the seeds added go again; slots the admin had before stay as they are.
    if (Array.isArray(slots)) await db.query('DELETE FROM sponsored_slots WHERE NOT (key = ANY($1::text[]))', [slots])
    await dropSetting(MARK)
  }
  return { slips, say: `removed ${orders.length} seed orders, ${entries.rowCount} ledger entries, ${topUps.rowCount} top-ups, ${bookings.rowCount} sponsored bookings, the accounts of ${vendors.length} seed vendors; selling columns cleared${mark ? ', rate and courier list put back' : ''}` }
}

// ── Create what is missing ──────────────────────────────────────────────────────────────────────
async function seed() {
  const v = await seedVendors()
  if (!v.one || !v.two) throw new Error('the seed vendors are missing: run "node scripts/vendor/seed-catalog.mjs" first')
  const shopRows = await q(`SELECT id, slug, vendor_id FROM shops WHERE slug = ANY($1::text[])`, [['seed-gadget-house', 'seed-kitchen-corner', 'seed-unlisted']])
  const shopOf = slug => shopRows.find(s => s.slug === slug)
  if (shopRows.length !== 3 || shopOf('seed-gadget-house').vendor_id !== v.one) throw new Error('the seed shops are missing: run "node scripts/vendor/seed-catalog.mjs" first')
  const owner = await one(`SELECT id FROM profiles WHERE email = 'seed-owner-one@example.invalid'`)
  const admin = await one(`SELECT id FROM profiles WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1`)
  const floorPaisa = Number((await setting('VENDOR_CREDIT_FLOOR')) ?? 500) * 100
  const said = []

  // What the seeds replace is written down once, before the first change.
  const gadget = shopOf('seed-gadget-house')
  const category = await one(
    `SELECT p.category_id AS id FROM products p WHERE p.shop_id = $1 AND p.category_id IS NOT NULL ORDER BY p.slug LIMIT 1`, [gadget.id])
  if (!(await setting(MARK))) {
    const had = category ? await one('SELECT bps FROM category_commissions WHERE category_id = $1', [category.id]) : null
    const slots = (await q('SELECT key FROM sponsored_slots')).map(r => r.key)
    await putSetting(MARK, JSON.stringify({ categoryId: category?.id ?? null, categoryBps: had?.bps ?? null, courierList: await setting('VENDOR_COURIER_LIST'), slots }))
  }

  // Accounts: both seed vendors, Vendor Two stays at zero.
  await ensureAccount(db, v.one)
  await ensureAccount(db, v.two)

  // The approved top-up, credited as the admin's approval does (moveCredit; a repeat is a duplicate).
  await db.query(
    `INSERT INTO vendor_top_ups (id, vendor_id, method, amount_paisa, approved_paisa, reference, reference_key, status, submitted_by, decided_by, decided_at, decision_note, created_at)
     VALUES ('seed-topup-approved', $1, 'BANK', 500000, 500000, 'SEED-TOPUP-1', 'SEEDTOPUP1', 'APPROVED', $2, $3, ${UTC}, 'Seed top-up', ${UTC})
     ON CONFLICT (id) DO NOTHING`, [v.one, owner?.id ?? 'seed', admin?.id ?? null])
  const topped = await moveCredit(db, { vendorId: v.one, kind: 'TOPUP', amountPaisa: 500000, floorPaisa, refType: 'TOPUP', refId: 'seed-topup-approved', actorId: admin?.id ?? null, note: 'Seed top-up' })
  if (!topped.ok && topped.reason !== 'duplicate') throw new Error(`the seed top-up was refused: ${topped.reason}`)
  said.push(topped.ok ? 'SEED Vendor One credited Rs 5,000' : 'SEED Vendor One was already credited')

  // The pending top-up with a slip: the file is written here and removed again if this run fails.
  let slip = null
  if (!(await one(`SELECT 1 FROM vendor_top_ups WHERE id = 'seed-topup-pending'`))) {
    const png = onePixelPng()
    slip = slipWritten = `${randomBytes(16).toString('hex')}.png`
    await mkdir(PROOFS, { recursive: true })
    await writeFile(join(PROOFS, slip), png, { flag: 'wx' })
    await db.query(
      `INSERT INTO vendor_top_ups (id, vendor_id, method, amount_paisa, reference, reference_key, proof_file, proof_type, proof_sha256, status, submitted_by, created_at)
       VALUES ('seed-topup-pending', $1, 'WALLET_QR', 200000, 'SEED-TOPUP-2', 'SEEDTOPUP2', $2, 'image/png', $3, 'PENDING', $4, ${UTC})`,
      [v.one, slip, createHash('sha256').update(png).digest('hex'), owner?.id ?? 'seed'])
    said.push('a pending top-up of Rs 2,000 with a slip')
  }

  // The two selling shops; Vendor Two's shop is left as it is.
  for (const s of SELLING) {
    await db.query(
      `UPDATE shops SET pickup_address = $2, pickup_district = $3, phone = $4, delivers_to = 'NEPAL', delivery_local = $5, delivery_elsewhere = $6,
              free_delivery_over = $7, selling_since = COALESCE(selling_since, ${UTC}), catalog_synced_at = ${UTC}, status = 'ACTIVE'
        WHERE id = $1`, [shopOf(s.slug).id, s.address, s.district, s.phone, s.local, s.elsewhere, s.free])
  }

  // One category rate of 8%.
  if (category) {
    await db.query(
      `INSERT INTO category_commissions (category_id, bps, updated_at) VALUES ($1, 800, ${UTC}) ON CONFLICT (category_id) DO UPDATE SET bps = 800, updated_at = ${UTC}`, [category.id])
  }

  // The courier list.
  await putSetting('VENDOR_COURIER_LIST', JSON.stringify(COURIERS))

  // The four sponsored slots, on sale at the defaults; a slot that exists is left as it is.
  let slotsAdded = 0
  for (const [key, d] of Object.entries(SLOT_DEFAULTS)) {
    const r = await db.query(
      `INSERT INTO sponsored_slots (key, price_paisa_per_day, capacity, on_sale, updated_at) VALUES ($1, $2, $3, true, ${UTC}) ON CONFLICT (key) DO NOTHING`,
      [key, d.pricePaisaPerDay, d.capacity])
    slotsAdded += r.rowCount
  }
  if (slotsAdded) said.push(`${slotsAdded} sponsored slots on sale`)

  // One order in each stage for seed-gadget-house.
  const product = await one(
    `SELECT id, name, price, sale_price, category_id, images FROM products WHERE shop_id = $1 AND stock > 0 AND is_active ORDER BY price DESC LIMIT 1`, [gadget.id])
  const rates = {
    defaultBps: Number((await setting('VENDOR_COMMISSION_BPS')) ?? 500),
    vendorBps: (await one('SELECT commission_bps FROM vendors WHERE id = $1', [v.one])).commission_bps,
    categoryBps: Object.fromEntries((await q('SELECT category_id, bps FROM category_commissions')).map(r => [r.category_id, r.bps])),
  }
  const price = Number(product.sale_price ?? product.price)
  let made = 0
  for (const [i, stage] of STAGES.entries()) {
    const id = SEED_ORDER(stage)
    if (await one('SELECT 1 FROM orders WHERE id = $1', [id])) continue
    const delivery = 100
    const c = orderCommission([{ productId: product.id, categoryId: product.category_id, price, quantity: 1 }], rates)
    const code = vendorOrderCode(vendorOrderPrefix('BP', gadget.slug), n => randomBytes(n))
    const phone = `98000000${String(60 + i).padStart(2, '0')}`
    const who = `seed-buyer-${stage.toLowerCase().replace('_', '-')}`
    await db.query(
      `INSERT INTO orders (id, order_code, status, total, subtotal, delivery_charge, cod_amount, payment_method, payment_status, shipping_option,
                           name, phone, email, address, city, shop_id, checkout_id, package_no, package_count, created_at, updated_at)
       VALUES ($1, $2, $3::"OrderStatus", $4, $5, $6, $4, 'COD', $7::"PaymentStatus", 'Seller delivery', $8, $9, $10, 'SEED Buyer street ${i + 1}', 'Kathmandu',
               $11, $12, 1, 1, ${UTC} - interval '${7 - i} hours', ${UTC})`,
      [id, code, STATUS[stage], price + delivery, price, delivery, stage === 'DELIVERED' ? 'PAID' : 'UNPAID',
        `SEED Buyer ${stage.charAt(0)}${stage.slice(1).toLowerCase().replace('_', ' ')}`, phone, `${who}@example.invalid`, gadget.id, `seed-checkout-${i + 1}`])
    await db.query(`INSERT INTO order_items (id, order_id, product_id, name, price, quantity, image) VALUES ($1, $2, $3, $4, $5, 1, $6)`,
      [`${id}-1`, id, product.id, product.name, price, product.images?.[0] ?? null])
    const after = STAGES.indexOf(stage)
    const accepted = stage !== 'NEW' && stage !== 'CANCELLED'
    const handed = ['HANDED_OVER', 'DELIVERED', 'RETURNED'].includes(stage)
    const ended = ['DELIVERED', 'RETURNED', 'CANCELLED'].includes(stage)
    await db.query(
      `INSERT INTO vendor_orders (order_id, shop_id, vendor_id, stage, commission_base_paisa, commission_paisa, commission_detail, settlement,
                                  accept_by, accepted_at, hand_over_by, packed_at, handed_over_at, delivered_at, returned_at, cancelled_at, closed_at,
                                  cancelled_by, cancel_reason, evidence, return_fault, buyer_key, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8,
               ${UTC} + interval '24 hours', $9::timestamp, $10::timestamp, $11::timestamp, $12::timestamp, $13::timestamp, $14::timestamp, $15::timestamp, $16::timestamp,
               $17, $18, $19, $20, $21, ${UTC}, ${UTC})`,
      [id, gadget.id, v.one, stage, c.basePaisa, c.commissionPaisa, JSON.stringify(c.detail),
        c.commissionPaisa === 0 ? 'NONE' : stage === 'DELIVERED' ? 'CHARGED' : ['RETURNED', 'CANCELLED'].includes(stage) ? 'RELEASED' : 'HELD',
        accepted ? new Date(Date.now() - 3_600_000) : null, accepted ? new Date(Date.now() + 3 * 86_400_000) : null,
        after >= 2 && stage !== 'CANCELLED' ? new Date(Date.now() - 2_400_000) : null, handed ? new Date(Date.now() - 1_800_000) : null,
        stage === 'DELIVERED' ? new Date() : null, stage === 'RETURNED' ? new Date() : null, stage === 'CANCELLED' ? new Date() : null, ended ? new Date() : null,
        stage === 'CANCELLED' ? 'SELLER' : null, stage === 'CANCELLED' ? 'OUT_OF_STOCK' : null, handed ? 'MANUAL' : null, stage === 'RETURNED' ? 'CUSTOMER' : null,
        `phone:${phone}`])
    if (handed) {
      await db.query(
        `INSERT INTO shipments (id, order_id, shop_id, provider, carrier_key, tracking_id, cod_amount, evidence, booked_at)
         VALUES ($1, $2, $3, 'MANUAL', 'SEEDEX', $4, $5, 'MANUAL', ${UTC})`, [`${id}-ship`, id, gadget.id, `SEEDTRACK${i + 1}`, price + delivery])
    }
    await db.query(`INSERT INTO order_status_logs (id, order_id, source, raw_status, mapped_status, comment, created_at) VALUES ($1, $2, 'SYSTEM', 'placed', 'PENDING', 'Order placed.', ${UTC})`, [`${id}-log`, id])
    if (c.commissionPaisa > 0) {
      const hold = await moveCredit(db, { vendorId: v.one, shopId: gadget.id, kind: 'COMMISSION_HOLD', amountPaisa: c.commissionPaisa, floorPaisa, refType: 'ORDER', refId: id })
      if (!hold.ok) throw new Error(`the hold of ${id} was refused: ${hold.reason}`)
      const settleKind = stage === 'DELIVERED' ? 'COMMISSION_CHARGE' : ['RETURNED', 'CANCELLED'].includes(stage) ? 'HOLD_RELEASE' : null
      if (settleKind) {
        const done = await moveCredit(db, { vendorId: v.one, shopId: gadget.id, kind: settleKind, amountPaisa: c.commissionPaisa, floorPaisa, refType: 'ORDER', refId: id })
        if (!done.ok) throw new Error(`the ${settleKind} of ${id} was refused: ${done.reason}`)
      }
    }
    made++
  }
  said.push(made ? `${made} seed-gadget-house orders (${product.name}, Rs ${price})` : 'the seed orders were already there')
  if (category) said.push(`category ${category.id} at 8%`)
  return { say: said.join('; ') }
}

let failed = false
try {
  await db.query('BEGIN')
  if (REMOVE) {
    const { slips, say } = await remove()
    await db.query('COMMIT')
    for (const name of slips) await unlink(join(PROOFS, name)).catch(() => {})
    console.log(say)
  } else {
    const { say } = await seed()
    await db.query('COMMIT')
    slipWritten = null
    console.log(say)
  }
  const problems = (await reconcileAll(db)).filter(r => !r.ok)
  console.log(problems.length ? `reconcile: ${problems.map(p => `${p.vendorId} ${p.problems.join('; ')}`).join(' | ')}` : 'reconcile: ok')
  if (problems.length) failed = true
} catch (err) {
  try { await db.query('ROLLBACK') } catch { /* the connection is gone */ }
  // The slip this run wrote has no row now: remove it.
  if (slipWritten) await unlink(join(PROOFS, slipWritten)).catch(() => {})
  console.error(`FAILED: ${err.message}`)
  failed = true
} finally {
  await db.end()
}

// The tick, once, so checkout can be switched on (it is live only while the tick ran in the last hour).
if (!REMOVE && !failed) {
  const secret = process.env.CRON_SECRET
  const r = secret ? await fetch(`${BASE}/api/cron/vendor-selling`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } }).catch(() => null) : null
  if (r?.ok) console.log('tick: ran')
  else console.log(`tick: not run (${!secret ? 'no CRON_SECRET' : r ? `answered ${r.status}` : `no server at ${BASE}`}); run it before switching checkout on`)
}
process.exitCode = failed ? 1 : 0
