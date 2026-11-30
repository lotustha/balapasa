/**
 * The look checks' own seed, on a developer's local database, after scripts/vendor/seed-catalog.mjs:
 *
 *   node scripts/look/seed-look.mjs            create what is missing, print the counts, write the picks
 *   node scripts/look/seed-look.mjs --remove   delete exactly what it made, print the counts (all zero)
 *
 * It makes:
 *   - a customer, seed-look-customer@example.invalid (its password printed once, when it is made),
 *     who follows two seed shops, has three saved products and one address
 *     ("SEED Tole, Ward 1, Kathmandu", 9800000000);
 *   - three house orders of that customer, inserted as rows named SEED with the ids
 *     seed-look-order-1 (PENDING, for the cancel check), -2 (SHIPPED) and -3 (DELIVERED). They are
 *     never placed through the order API, so no message, stock change or courier call can happen;
 *   - a plain house product, seed-look-plain, which the three orders hold (no real product sits
 *     in a seed order);
 *   - for the product page's rarely used branches, each only when the database has no product of
 *     that kind already: a subscription product (with a seed plan), a bundle (two parts), a product
 *     with a video (a local address, so no outside player loads) and a product on sale with
 *     maxPerCustomerOnSale 2 and a saleInitialStock;
 *   - a vendor invite with the token seed-look-invite, to SEED Vendor One, for a .invalid address.
 *
 * It writes the slugs to open for each kind (its own, or the existing product it found) to
 * .superpowers/sdd/2026-11-30-marketplace-look/look-picks.json, for the sweep.
 *
 * Its rows are found by their own marks (seed-look- slugs and ids, the customer's email, the
 * plan's name, the invite's token), so --remove never relies on seed-catalog. Note that
 * seed-catalog.mjs --remove deletes every seed-*@example.invalid profile and address, the look
 * customer's among them; run this --remove first.
 *
 * The seed shops' appearance (Task 6 on) is not set yet: the columns do not exist.
 *
 * Local only (assertLocalOnly). Everything is invented.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { config } from 'dotenv'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import { createId } from '@paralleldrive/cuid2'
import { useUtc } from '../daraz/utc.mjs'
import { HOUSE_SHOP_SLUG } from '../daraz/catalog-rules.mjs'
import { assertLocalOnly, databaseUrl } from '../vendor/local-only.mjs'

config({ path: '.env.local', quiet: true })
assertLocalOnly('the look seed')

const REMOVE = process.argv.includes('--remove')
const SCRATCH = '.superpowers/sdd/2026-11-30-marketplace-look'
export const PICKS_FILE = path.join(SCRATCH, 'look-picks.json')

export const CUSTOMER_EMAIL = 'seed-look-customer@example.invalid'
const INVITEE = 'seed-look-invitee@example.invalid'
const INVITE_TOKEN = 'seed-look-invite'
const PLAN = 'SEED Look Plan'
const IMAGE = '/logo.png'
const DAY = 86_400_000
const ORDER_IDS = ['seed-look-order-1', 'seed-look-order-2', 'seed-look-order-3']
const ADDRESS = 'SEED Tole, Ward 1, Kathmandu'
const PHONE = '9800000000'
const tokenHash = createHash('sha256').update(INVITE_TOKEN).digest('hex')

const db = new pg.Client({ connectionString: databaseUrl() })
await db.connect()
await useUtc(db)
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0] ?? null
const count = async (sql, params = []) => Number((await one(sql, params)).n)

/** What this seed holds now, by its own marks. The same numbers after every run that adds; zero after --remove. */
async function counts() {
  const customer = await one('SELECT id FROM profiles WHERE email = $1', [CUSTOMER_EMAIL])
  const uid = customer?.id ?? '00000000-0000-0000-0000-000000000000'
  return {
    customer: customer ? 1 : 0,
    follows: await count('SELECT count(*) AS n FROM shop_follows WHERE user_id = $1', [uid]),
    saved: await count('SELECT count(*) AS n FROM wishlist_items WHERE user_id = $1', [uid]),
    addresses: await count('SELECT count(*) AS n FROM addresses WHERE user_id = $1', [uid]),
    orders: await count('SELECT count(*) AS n FROM orders WHERE id = ANY($1::text[])', [ORDER_IDS]),
    orderItems: await count('SELECT count(*) AS n FROM order_items WHERE order_id = ANY($1::text[])', [ORDER_IDS]),
    products: await count(`SELECT count(*) AS n FROM products WHERE slug LIKE 'seed-look-%' AND name LIKE 'SEED %'`),
    plans: await count('SELECT count(*) AS n FROM plans WHERE name = $1', [PLAN]),
    bundleParts: await count(`SELECT count(*) AS n FROM bundle_items WHERE bundle_product_id IN (SELECT id FROM products WHERE slug LIKE 'seed-look-%')`),
    invites: await count('SELECT count(*) AS n FROM vendor_invites WHERE token_hash = $1', [tokenHash]),
  }
}

async function remove() {
  const ours = (await q(`SELECT id FROM products WHERE slug LIKE 'seed-look-%' AND name LIKE 'SEED %'`)).map(p => p.id)
  const customer = await one('SELECT id FROM profiles WHERE email = $1', [CUSTOMER_EMAIL])
  await db.query('DELETE FROM order_status_logs WHERE order_id = ANY($1::text[])', [ORDER_IDS])
  await db.query('DELETE FROM notification_logs WHERE order_id = ANY($1::text[])', [ORDER_IDS])
  await db.query('DELETE FROM order_items WHERE order_id = ANY($1::text[])', [ORDER_IDS])
  await db.query('DELETE FROM orders WHERE id = ANY($1::text[])', [ORDER_IDS])
  await db.query('DELETE FROM bundle_items WHERE bundle_product_id = ANY($1::text[]) OR component_product_id = ANY($1::text[])', [ours])
  await db.query('DELETE FROM wishlist_items WHERE product_id = ANY($1::text[])', [ours])
  await db.query('DELETE FROM reviews WHERE product_id = ANY($1::text[])', [ours])
  await db.query('DELETE FROM inventory_logs WHERE product_id = ANY($1::text[])', [ours])
  await db.query('DELETE FROM price_history WHERE product_id = ANY($1::text[])', [ours])
  await db.query('DELETE FROM products WHERE id = ANY($1::text[])', [ours])
  await db.query('DELETE FROM plans WHERE name = $1 AND id NOT IN (SELECT plan_id FROM products WHERE plan_id IS NOT NULL)', [PLAN])
  await db.query('DELETE FROM vendor_invites WHERE token_hash = $1', [tokenHash])
  if (customer) {
    for (const table of ['shop_follows', 'wishlist_items', 'addresses', 'reviews']) {
      await db.query(`DELETE FROM ${table} WHERE user_id = $1`, [customer.id])
    }
    await db.query('DELETE FROM profiles WHERE id = $1', [customer.id])
  }
  if (fs.existsSync(PICKS_FILE)) fs.rmSync(PICKS_FILE)
}

/** One house product of ours, made when its slug is free. Returns its id. */
async function houseProduct({ slug, name, price, stock, categoryId, shopId, extra = {} }) {
  const found = await one('SELECT id FROM products WHERE slug = $1', [slug])
  if (found) return found.id
  const id = createId()
  const cols = {
    id, name, slug, description: `<p>Invented description of ${name}.</p>`, price, stock, images: [IMAGE], category_id: categoryId,
    tags: [], is_active: true, is_new: false, track_inventory: true, brand: 'SEED Brand', shop_id: shopId, rating: 0, review_count: 0, ...extra,
  }
  const names = Object.keys(cols)
  await db.query(
    `INSERT INTO products (${names.join(', ')}, created_at, updated_at) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}, now(), now())`,
    Object.values(cols))
  return id
}

/** The slug of a product of that kind that is not ours, or null. */
const existing = where => one(`SELECT slug FROM products WHERE is_active AND slug NOT LIKE 'seed-look-%' AND ${where} ORDER BY slug LIMIT 1`)

async function seed() {
  const shops = await q(`SELECT id, slug FROM shops WHERE slug = ANY($1::text[]) ORDER BY slug`, [['seed-gadget-house', 'seed-kitchen-corner']])
  if (shops.length !== 2) throw new Error('run scripts/vendor/seed-catalog.mjs first: the seed shops are missing')
  const owner = await one(`SELECT v.id AS vendor_id, m.profile_id FROM vendors v JOIN vendor_members m ON m.vendor_id = v.id AND m.is_owner
                            WHERE v.name = 'SEED Vendor One' AND v.email = 'seed-vendor-one@example.invalid'`)
  if (!owner) throw new Error('SEED Vendor One is missing: run scripts/vendor/seed-catalog.mjs first')
  const category = await one(
    `SELECT c.id FROM categories c WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.is_active) ORDER BY c.slug LIMIT 1`)
  if (!category) throw new Error('this database has no category with an active product')
  const house = await one(`SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug = $1 AND v.is_platform`, [HOUSE_SHOP_SLUG])
  const base = { categoryId: category.id, shopId: house?.id ?? null }

  // The customer.
  let customer = await one('SELECT id FROM profiles WHERE email = $1', [CUSTOMER_EMAIL])
  if (!customer) {
    const password = randomBytes(9).toString('base64url')
    customer = await one(
      `INSERT INTO profiles (id, email, password, name, phone, role, email_verified_at, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'SEED Look Customer', $3, 'CUSTOMER', now(), now(), now()) RETURNING id`,
      [CUSTOMER_EMAIL, await bcrypt.hash(password, 10), PHONE])
    console.log(`customer ${CUSTOMER_EMAIL} made; its password, shown only now: ${password}`)
  }

  // Products: the plain one, then the rare kinds where the database has none.
  const plainId = await houseProduct({ ...base, slug: 'seed-look-plain', name: 'SEED Look Plain', price: 1200, stock: 25 })
  const picks = { plain: 'seed-look-plain' }

  const sub = await existing(`kind = 'SUBSCRIPTION' AND plan_id IS NOT NULL`)
  if (sub) picks.subscription = sub.slug
  else {
    let plan = await one('SELECT id FROM plans WHERE name = $1', [PLAN])
    if (!plan) {
      plan = await one(
        `INSERT INTO plans (id, name, description, amount, interval, interval_count, trial_days, is_active, created_at, updated_at)
         VALUES ($1, $2, 'Invented plan for the look checks.', 499, 'MONTHLY', 1, 0, true, now(), now()) RETURNING id`, [createId(), PLAN])
    }
    await houseProduct({ ...base, slug: 'seed-look-subscription', name: 'SEED Look Subscription', price: 499, stock: 100,
      extra: { kind: 'SUBSCRIPTION', plan_id: plan.id, track_inventory: false } })
    picks.subscription = 'seed-look-subscription'
  }

  const bundle = await existing(`kind = 'BUNDLE'`)
  if (bundle) picks.bundle = bundle.slug
  else {
    const partId = await houseProduct({ ...base, slug: 'seed-look-part', name: 'SEED Look Part', price: 300, stock: 30 })
    const bundleId = await houseProduct({ ...base, slug: 'seed-look-bundle', name: 'SEED Look Bundle', price: 1400, stock: 0,
      extra: { kind: 'BUNDLE', track_inventory: false } })
    for (const [i, componentId] of [plainId, partId].entries()) {
      await db.query(
        `INSERT INTO bundle_items (id, bundle_product_id, component_product_id, quantity, sort_order, created_at)
         VALUES ($1, $2, $3, 1, $4, now()) ON CONFLICT (bundle_product_id, component_product_id) DO NOTHING`, [createId(), bundleId, componentId, i])
    }
    picks.bundle = 'seed-look-bundle'
  }

  const video = await existing(`video_url IS NOT NULL AND video_url <> ''`)
  if (video) picks.video = video.slug
  else {
    // A local address: the player is drawn and no outside site is asked for anything.
    await houseProduct({ ...base, slug: 'seed-look-video', name: 'SEED Look Video', price: 950, stock: 12, extra: { video_url: '/seed-look-video.mp4' } })
    picks.video = 'seed-look-video'
  }

  const onSale = await existing(`sale_price IS NOT NULL AND sale_price < price AND max_per_customer_on_sale IS NOT NULL AND sale_initial_stock IS NOT NULL
                                 AND (sale_price_expires_at IS NULL OR sale_price_expires_at > now() + interval '30 days')`)
  if (onSale) picks.onSale = onSale.slug
  else {
    // Ends a year from when it was made, so it does not lapse during the work.
    await houseProduct({ ...base, slug: 'seed-look-on-sale', name: 'SEED Look On Sale', price: 2000, stock: 14,
      extra: { sale_price: 1500, sale_initial_stock: 20, max_per_customer_on_sale: 2, sale_price_expires_at: new Date(Date.now() + 365 * DAY) } })
    picks.onSale = 'seed-look-on-sale'
  }

  // The seed shops' own cases, from seed-catalog.mjs.
  const gadget = shops.find(s => s.slug === 'seed-gadget-house')
  const gadgetProducts = await q('SELECT id, slug, name, price FROM products WHERE shop_id = $1 ORDER BY slug', [gadget.id])
  picks.variants = gadgetProducts.find(p => p.name.endsWith('Tote Bag'))?.slug ?? null
  picks.soldOut = gadgetProducts.find(p => p.name.endsWith('Door Mat'))?.slug ?? null

  // Follows, saved products, the address.
  for (const s of shops) {
    await db.query(`INSERT INTO shop_follows (id, user_id, shop_id, created_at) VALUES ($1, $2, $3, now()) ON CONFLICT (user_id, shop_id) DO NOTHING`,
      [createId(), customer.id, s.id])
  }
  const lamp = gadgetProducts.find(p => p.name.endsWith('Desk Lamp'))
  const pot = gadgetProducts.find(p => p.name.endsWith('Plant Pot'))
  for (const productId of [plainId, lamp?.id, pot?.id].filter(Boolean)) {
    await db.query(`INSERT INTO wishlist_items (id, user_id, product_id, created_at) VALUES ($1, $2, $3, now()) ON CONFLICT (user_id, product_id) DO NOTHING`,
      [createId(), customer.id, productId])
  }
  if (!(await one('SELECT id FROM addresses WHERE user_id = $1', [customer.id]))) {
    await db.query(
      `INSERT INTO addresses (id, user_id, label, name, phone, address, city, is_default, tole, ward)
       VALUES ($1, $2, 'Home', 'SEED Look Customer', $3, $4, 'Kathmandu', true, 'SEED Tole', '1')`, [createId(), customer.id, PHONE, ADDRESS])
  }

  // Three orders, as rows: nothing is sent, no stock moves, no courier is asked.
  const plain = await one('SELECT id, name, price FROM products WHERE id = $1', [plainId])
  const orders = [
    { id: ORDER_IDS[0], status: 'PENDING', qty: 1, daysAgo: 1 },
    { id: ORDER_IDS[1], status: 'SHIPPED', qty: 2, daysAgo: 5 },
    { id: ORDER_IDS[2], status: 'DELIVERED', qty: 1, daysAgo: 12 },
  ]
  for (const [i, o] of orders.entries()) {
    if (await one('SELECT id FROM orders WHERE id = $1', [o.id])) continue
    const subtotal = plain.price * o.qty
    const at = new Date(Date.now() - o.daysAgo * DAY)
    await db.query(
      `INSERT INTO orders (id, order_code, user_id, status, total, subtotal, delivery_charge, name, phone, email, address, city,
                           payment_method, payment_status, source, delivery_mode, notes, created_at, updated_at)
       VALUES ($1, $2, $3, $4::"OrderStatus", $5, $6, 100, 'SEED Look Customer', $7, $8, $9, 'Kathmandu',
               'COD', $10::"PaymentStatus", 'ONLINE', 'PAID', 'SEED order for the look checks', $11, $11)`,
      [o.id, `SEED-LOOK-${i + 1}`, customer.id, o.status, subtotal + 100, subtotal, PHONE, CUSTOMER_EMAIL, ADDRESS,
        o.status === 'DELIVERED' ? 'PAID' : 'UNPAID', at])
    await db.query(
      `INSERT INTO order_items (id, order_id, product_id, quantity, price, name, image) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [createId(), o.id, plain.id, o.qty, plain.price, plain.name, IMAGE])
  }

  // The invite, for the invite page.
  if (!(await one('SELECT id FROM vendor_invites WHERE token_hash = $1', [tokenHash]))) {
    await db.query(
      `INSERT INTO vendor_invites (id, vendor_id, email, grants, token_hash, expires_at, invited_by, created_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '365 days', $6, now())`,
      [createId(), owner.vendor_id, INVITEE, JSON.stringify([{ shopId: gadget.id, role: 'PACKER' }]), tokenHash, owner.profile_id])
  }

  fs.mkdirSync(SCRATCH, { recursive: true })
  // A cart line as the store keeps it in localStorage (balapasa_cart), for the filled cart.
  const cartItem = { id: plain.id, name: plain.name, price: plain.price, salePrice: null, image: IMAGE, quantity: 1, slug: 'seed-look-plain' }
  fs.writeFileSync(PICKS_FILE, JSON.stringify({ ...picks, cartItem, customer: CUSTOMER_EMAIL, orders: ORDER_IDS, invite: INVITE_TOKEN }, null, 1))
  console.log(`picks written to ${PICKS_FILE}: ${Object.entries(picks).map(([k, v]) => `${k}=${v}`).join(' ')}`)
}

try {
  await db.query('BEGIN')
  await (REMOVE ? remove() : seed())
  await db.query('COMMIT')
  console.log(`${REMOVE ? 'after removing' : 'seed'}: ${Object.entries(await counts()).map(([k, v]) => `${k} ${v}`).join(', ')}`)
} catch (err) {
  try { await db.query('ROLLBACK') } catch { /* the connection is gone */ }
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
