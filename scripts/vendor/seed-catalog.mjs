/**
 * Throwaway vendor shops and products for a developer's local database, so that everything about
 * vendor catalogs can be seen and checked without an outside seller and without calling Daraz.
 *
 *   node scripts/vendor/seed-catalog.mjs               create what is missing, refresh the shops' "copied at" time
 *   node scripts/vendor/seed-catalog.mjs --hand-made   also two hand-made products of the house shop
 *   node scripts/vendor/seed-catalog.mjs --remove      delete everything the seed shops own, and the shops
 *
 * It refuses to run anywhere but a developer machine with a local database (local-only.mjs).
 *
 * Everything is invented: names start with SEED, slugs with seed-, emails are seed-*@example.invalid
 * (the app never sends mail there), Daraz ids are in the 992xxxxxxx ranges. The shops have no Daraz
 * connection, so a real catalog-sync.mjs run never picks them up.
 *
 * A vendor shop that was not copied for 3 days is closed as stale: run this again when a manual
 * check finds seed products missing from lists.
 */
import { useUtc } from '../daraz/utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { createId } from '@paralleldrive/cuid2'
import { HOUSE_SHOP_SLUG } from '../daraz/catalog-rules.mjs'
import { assertLocalOnly, databaseUrl } from './local-only.mjs'

config({ path: '.env.local', quiet: true })

const REMOVE = process.argv.includes('--remove')
const HAND_MADE = process.argv.includes('--hand-made')

assertLocalOnly('the seeds')

const db = new pg.Client({ connectionString: databaseUrl() })
await db.connect()
await useUtc(db)
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const one = async (sql, params = []) => (await q(sql, params))[0] ?? null

const DAY = 86_400_000
const mail = name => `seed-${name}@example.invalid`
const IMAGE = '/logo.png' // a file the site already serves: an invented host would not load
const NASTY = '<img src=x onerror=alert(1)><script>alert(2)</script>'

const VENDORS = [
  { key: 'one', name: 'SEED Vendor One' },
  { key: 'two', name: 'SEED Vendor Two' },
]
const SHOPS = [
  { vendor: 'one', slug: 'seed-gadget-house', name: 'SEED Gadget House', label: 'Gadget', base: 9920000000,
    listed: true, tier: 'TRUSTED', limit: 100, percent: -5, featured: true, publicDaysAgo: 60 },
  { vendor: 'one', slug: 'seed-kitchen-corner', name: 'SEED Kitchen Corner', label: 'Kitchen', base: 9920100000,
    listed: true, tier: 'NEW', limit: 2, percent: 0, featured: false, publicDaysAgo: 0 },
  { vendor: 'two', slug: 'seed-unlisted', name: 'SEED Unlisted', label: 'Unlisted', base: 9920200000,
    listed: false, tier: 'NEW', limit: 10, percent: 0, featured: false, publicDaysAgo: null },
]
// Twelve per shop. `soldOut`, `variants`, `nasty` and `reviews` mark the cases the checks look for.
const THINGS = [
  { name: 'Desk Lamp', price: 1450, stock: 14, reviews: [5, 4, 5] },
  { name: 'Wall Hook Set', price: 380, sale: 320, stock: 40, reviews: [4, 3] },
  { name: 'Storage Box', price: 990, stock: 9 },
  { name: 'Door Mat', price: 650, stock: 0, soldOut: true },
  { name: 'Water Bottle', price: 720, stock: 22 },
  { name: 'Tote Bag', price: 540, stock: 15, variants: [{ title: 'Small', price: 540, stock: 8 }, { title: 'Large', price: 690, stock: 7 }] },
  { name: 'Phone Stand', price: 410, stock: 31 },
  { name: 'Hand Towel', price: 290, stock: 18, nasty: true },
  { name: 'Plant Pot', price: 860, sale: 775, stock: 6 },
  { name: 'Notebook', price: 230, stock: 50 },
  { name: 'Cable Clip Pack', price: 180, stock: 60 },
  { name: 'Shoe Rack', price: 2350, stock: 4 },
]
const HAND = [
  { name: 'SEED Hand-made', slug: 'seed-hand-made', sku: 'HM-SEED-1', price: 1100 },
  { name: 'SEED Hand-made no SKU', slug: 'seed-hand-made-no-sku', sku: null, price: 900 },
]

const slugify = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

// ── Remove: defined by ownership, not by what this script remembers creating ───────────────────
async function remove() {
  // Never a platform shop, whatever it is called.
  const shops = (await q(
    `SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug LIKE 'seed-%' AND v.is_platform = false`)).map(s => s.id)
  const products = (await q('SELECT id FROM products WHERE shop_id = ANY($1::text[])', [shops])).map(p => p.id)
  const hand = (await q(`SELECT id FROM products WHERE slug = ANY($1::text[]) AND name LIKE 'SEED %'`, [HAND.map(h => h.slug)])).map(p => p.id)
  const all = [...products, ...hand]

  await db.query('DELETE FROM reviews WHERE product_id = ANY($1::text[])', [all])
  await db.query('DELETE FROM wishlist_items WHERE product_id = ANY($1::text[])', [all])
  await db.query('DELETE FROM inventory_logs WHERE product_id = ANY($1::text[])', [all])
  await db.query('DELETE FROM product_variants WHERE product_id = ANY($1::text[])', [all])
  await db.query('DELETE FROM product_options WHERE product_id = ANY($1::text[])', [all])
  await db.query('DELETE FROM price_history WHERE shop_id = ANY($1::text[]) OR product_id = ANY($2::text[])', [shops, all])
  await db.query('DELETE FROM products WHERE id = ANY($1::text[])', [all])
  await db.query('DELETE FROM shop_follows WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM shop_day_orders WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM sync_runs WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM marketplace_orders WHERE shop_id = ANY($1::text[])', [shops])
  await db.query('DELETE FROM shops WHERE id = ANY($1::text[])', [shops])
  // Their credit rows next: an account, an entry or a withdrawal holds its vendor in place. Each
  // table is looked up first, so this still runs on a database from before vendor selling. The
  // entries are append-only; this transaction alone may delete them (assertLocalOnly ran above).
  const seedVendors = (await q(
    `SELECT id FROM vendors WHERE name LIKE 'SEED %' AND email LIKE 'seed-%@example.invalid' AND is_platform = false`)).map(v => v.id)
  const exists = async table => (await q('SELECT to_regclass($1) IS NOT NULL AS ok', [table]))[0].ok
  if (await exists('vendor_credit_entries')) {
    await db.query("SET LOCAL balapasa.ledger_cleanup = 'on'")
    await db.query('DELETE FROM vendor_credit_entries WHERE vendor_id = ANY($1::text[])', [seedVendors])
  }
  if (await exists('vendor_withdrawals')) await db.query('DELETE FROM vendor_withdrawals WHERE vendor_id = ANY($1::text[])', [seedVendors])
  if (await exists('vendor_top_ups')) await db.query('DELETE FROM vendor_top_ups WHERE vendor_id = ANY($1::text[])', [seedVendors])
  if (await exists('vendor_credit_accounts')) await db.query('DELETE FROM vendor_credit_accounts WHERE vendor_id = ANY($1::text[])', [seedVendors])
  // The vendors (their members and invites go with them), then the people.
  const vendors = await db.query(`DELETE FROM vendors WHERE name LIKE 'SEED %' AND email LIKE 'seed-%@example.invalid' AND is_platform = false`)
  await db.query(`DELETE FROM vendor_members WHERE profile_id IN (SELECT id FROM profiles WHERE email LIKE 'seed-%@example.invalid')`)
  await db.query(`DELETE FROM vendor_invites WHERE email LIKE 'seed-%@example.invalid'`)
  await db.query(`DELETE FROM reviews WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE 'seed-%@example.invalid')`)
  await db.query(`DELETE FROM addresses WHERE user_id IN (SELECT id FROM profiles WHERE email LIKE 'seed-%@example.invalid')`)
  const profiles = await db.query(`DELETE FROM profiles WHERE email LIKE 'seed-%@example.invalid'`)
  console.log(`removed ${products.length} seed-shop products, ${hand.length} hand-made seed products, ${shops.length} shops, ${vendors.rowCount} vendors, ${profiles.rowCount} profiles`)
}

// ── Create what is missing ──────────────────────────────────────────────────────────────────────
async function profile(key, name) {
  await db.query(
    `INSERT INTO profiles (id, email, name, role, email_verified_at, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, $2, 'CUSTOMER', now(), now(), now()) ON CONFLICT (email) DO NOTHING`, [mail(key), name])
  return one('SELECT id, email FROM profiles WHERE email = $1', [mail(key)])
}

async function vendor({ key, name }) {
  const found = await one('SELECT id FROM vendors WHERE name = $1 AND email = $2', [name, mail(`vendor-${key}`)])
  if (found) return found.id
  const id = createId()
  await db.query(
    `INSERT INTO vendors (id, name, contact_name, phone, email, pan, status, submitted_at, approved_at, created_at, updated_at)
     VALUES ($1, $2, 'SEED Contact', '9800000000', $3, '100000000', 'ACTIVE', now(), now(), now(), now())`, [id, name, mail(`vendor-${key}`)])
  return id
}

async function shop(vendorId, s) {
  await db.query(
    `INSERT INTO shops (id, vendor_id, name, slug, status, listed, public_since, catalog_sync, price_percent, tier, daily_order_limit, featured,
                        catalog_status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'ACTIVE', $5, $6, true, $7, $8::"ShopTier", $9, $10, 'OK', now(), now())
     ON CONFLICT (slug) DO NOTHING`,
    [createId(), vendorId, s.name, s.slug, s.listed, s.publicDaysAgo === null ? null : new Date(Date.now() - s.publicDaysAgo * DAY),
      s.percent, s.tier, s.limit, s.featured])
  const row = await one('SELECT id, vendor_id FROM shops WHERE slug = $1', [s.slug])
  if (row.vendor_id !== vendorId) throw new Error(`a shop with the slug ${s.slug} already exists and is not a seed shop`)
  // Every run: a vendor shop not copied for 3 days is closed as stale.
  await db.query(`UPDATE shops SET catalog_synced_at = now(), catalog_status = 'OK' WHERE id = $1`, [row.id])
  return row.id
}

async function member(vendorId, profileId, isOwner, grants = []) {
  const made = await one(
    `INSERT INTO vendor_members (id, vendor_id, profile_id, is_owner, created_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (vendor_id, profile_id) DO NOTHING RETURNING id`, [createId(), vendorId, profileId, isOwner])
  if (!made) return
  for (const g of grants) await db.query('INSERT INTO shop_roles (id, member_id, shop_id, role) VALUES ($1, $2, $3, $4)', [createId(), made.id, g.shopId, g.role])
}

/** One product, with its options, variants and reviews. Returns its id, or null when it was already there. */
async function product({ shopId, categoryId, name, slug, sku, itemId, price, sale = null, stock, description, isNew = false, variants = [], reviews = [], skuBase = 0 }) {
  const taken = sku === null
    ? await one('SELECT id FROM products WHERE slug = $1', [slug])
    : await one('SELECT id FROM products WHERE sku = $1 OR slug = $2', [sku, slug])
  if (taken) return null
  const id = createId()
  const rating = reviews.length ? Math.round((reviews.reduce((a, b) => a + b, 0) / reviews.length) * 10) / 10 : 0
  await db.query(
    `INSERT INTO products (id, name, slug, description, price, sale_price, cost_price, stock, images, category_id, tags, is_active, is_new,
                           track_inventory, brand, sku, shop_id, daraz_item_id, rating, review_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9, '{}', true, $10, true, 'SEED Brand', $11, $12, $13, $14, $15, now(), now())`,
    [id, name, slug, description, price, sale, stock, [IMAGE], categoryId, isNew, sku, shopId, itemId, rating, reviews.length])
  if (variants.length) {
    await db.query('INSERT INTO product_options (id, product_id, name, position, "values") VALUES ($1, $2, $3, 0, $4)',
      [createId(), id, 'Size', variants.map(v => v.title)])
    for (const [i, v] of variants.entries()) {
      const skuId = String(skuBase + i + 1)
      await db.query(
        `INSERT INTO product_variants (id, product_id, title, sku, price, stock, image, options, is_active, daraz_sku_id, daraz_item_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, true, $8, $9, now())`,
        [createId(), id, v.title, `DZ-${skuId}`, v.price, v.stock, JSON.stringify({ Size: v.title }), skuId, itemId])
    }
  }
  for (const [i, stars] of reviews.entries()) {
    await db.query(
      `INSERT INTO reviews (id, product_id, rating, comment, created_at, source, author_name, external_id)
       VALUES ($1, $2, $3, $4, now() - ($5 || ' days')::interval, 'daraz', $6, $7)`,
      [createId(), id, stars, `SEED review ${i + 1} of ${name}`, String(i + 1), `SEED Buyer ${i + 1}`, `seed-review-${itemId ?? slug}-${i + 1}`])
  }
  return id
}

async function seed() {
  const categories = await q(
    `SELECT c.id, c.slug FROM categories c WHERE EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.is_active) ORDER BY c.slug LIMIT 4`)
  if (!categories.length) throw new Error('this database has no category with an active product to put seed products in')

  const vendorIds = {}
  for (const v of VENDORS) {
    vendorIds[v.key] = await vendor(v)
    await member(vendorIds[v.key], (await profile(`owner-${v.key}`, `SEED Owner ${v.key === 'one' ? 'One' : 'Two'}`)).id, true)
  }

  const created = []
  const shopIds = {}
  for (const s of SHOPS) {
    const shopId = shopIds[s.slug] = await shop(vendorIds[s.vendor], s)
    let made = 0
    for (const [i, t] of THINGS.entries()) {
      const itemId = String(s.base + i + 1)
      const name = `SEED ${s.label} ${t.name}`
      const id = await product({
        shopId, categoryId: categories[i % categories.length].id, name, slug: `seed-${slugify(`${s.label} ${t.name}`)}-${itemId}`,
        sku: `DZ-${itemId}`, itemId, price: t.price, sale: t.sale ?? null, stock: t.stock,
        description: t.nasty ? `<p>Invented description of ${name}.</p>${NASTY}` : `<p>Invented description of ${name}.</p>`,
        variants: t.variants ?? [], reviews: t.reviews ?? [], skuBase: s.base + 1000 + i * 10,
      })
      if (id) { made++; created.push({ shop: s.slug, sku: `DZ-${itemId}`, id }) }
    }
    // What the catalog job keeps on the shop row after a run.
    await db.query(
      `UPDATE shops s SET product_count = (SELECT count(*) FROM products p WHERE p.shop_id = s.id AND p.is_active),
              rating_count = COALESCE((SELECT count(*) FROM reviews r JOIN products p ON p.id = r.product_id WHERE p.shop_id = s.id), 0),
              rating_avg = COALESCE((SELECT avg(r.rating) FROM reviews r JOIN products p ON p.id = r.product_id WHERE p.shop_id = s.id), 0)
        WHERE s.id = $1`, [shopId])
    console.log(`${s.slug}: shop ${shopId}, ${made} product${made === 1 ? '' : 's'} created, ${THINGS.length - made} already there`)
  }

  const gadget = shopIds['seed-gadget-house']
  await member(vendorIds.one, (await profile('manager', 'SEED Manager')).id, false, [{ shopId: gadget, role: 'MANAGER' }])
  await member(vendorIds.one, (await profile('packer', 'SEED Packer')).id, false, [{ shopId: gadget, role: 'PACKER' }])

  if (HAND_MADE) {
    // Public products of the house shop. A database with no house shop keeps them shop-less, which means the same.
    const house = await one(`SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE s.slug = $1 AND v.is_platform = true`, [HOUSE_SHOP_SLUG])
    for (const h of HAND) {
      const id = await product({
        shopId: house?.id ?? null, categoryId: categories[0].id, name: h.name, slug: h.slug, sku: h.sku, itemId: null,
        price: h.price, stock: 5, description: `<p>Invented description of ${h.name}.</p>`, isNew: true,
      })
      if (id) created.push({ shop: house ? HOUSE_SHOP_SLUG : 'no shop', sku: h.sku ?? '(no SKU)', id })
    }
    console.log(`hand-made: ${HAND.map(h => h.slug).join(', ')} ${house ? `owned by ${HOUSE_SHOP_SLUG}` : 'with no shop (this database has no house shop)'}`)
  }

  for (const c of created) console.log(`  ${c.shop}  ${c.sku}  ${c.id}`)
  const people = await q(`SELECT email, id FROM profiles WHERE email LIKE 'seed-%@example.invalid' ORDER BY email`)
  console.log(`people: ${people.map(p => `${p.email} ${p.id}`).join(', ')}`)
  if (!created.length) console.log('nothing new: the seeds were already there; the shops are marked as copied just now')
}

try {
  await db.query('BEGIN')
  await (REMOVE ? remove() : seed())
  await db.query('COMMIT')
} catch (err) {
  try { await db.query('ROLLBACK') } catch { /* the connection is gone */ }
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
