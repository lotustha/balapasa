/**
 * Gives every existing product a shop: the house shop (TrendWave). Writes the house shop's
 * storefront settings once, and the Daraz ids that can be read off a DZ- SKU. Until this has run,
 * the storefront stays in single-seller (legacy) mode. Safe to run any number of times.
 *
 *   node scripts/vendor/assign-products.mjs [--dry-run] [--production]
 *
 * This is the one script of the vendor catalog work that is meant to run on the live database: the
 * deploy workflow runs it between the schema push and the build. Anywhere that is not a developer
 * machine on a local database it therefore asks for --production, and refuses without it.
 *
 * Everything it writes is in one transaction. A database with no platform vendor is a resting
 * state, not an error: it prints why and exits 0, so that a deploy is never aborted by it.
 */
import { useUtc } from '../daraz/utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { HOUSE_SHOP_SLUG } from '../daraz/catalog-rules.mjs'
import { databaseUrl, localOnlyRefusal } from './local-only.mjs'
import { planAssignment, leftoverWarning, HOUSE_TIER, MIRROR_SHOP_SLUG } from './assign-products-plan.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')
const PRODUCTION = process.argv.includes('--production')
const DZ = '^DZ-[0-9]+$'

const url = databaseUrl()
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
let host = 'unknown host'
try { host = new URL(url).host } catch { /* printed as unknown */ }
console.log(`database: ${host}`)

const notLocal = localOnlyRefusal({ env: process.env, cwd: process.cwd(), url })
if (notLocal !== null && !PRODUCTION) {
  console.error(`refusing: this is not a developer machine on a local database (${notLocal}). Pass --production to run it here.`)
  process.exit(2)
}

const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db) // now() must land in the columns as UTC, which is how the site reads them

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0] ?? null
const count = async (sql, params = []) => Number((await one(sql, params)).n)

async function platformShop(slug) {
  const row = await one(
    `SELECT s.id, s.catalog_backfilled_at FROM shops s JOIN vendors v ON v.id = s.vendor_id
      WHERE s.slug = $1 AND v.is_platform = true`, [slug])
  return row ? { id: row.id, backfilledAt: row.catalog_backfilled_at } : null
}

async function readState() {
  const house = await platformShop(HOUSE_SHOP_SLUG)
  return {
    platformVendor: Boolean(await one('SELECT 1 AS ok FROM vendors WHERE is_platform = true LIMIT 1')),
    house,
    mirror: await platformShop(MIRROR_SHOP_SLUG),
    unowned: await count('SELECT count(*) AS n FROM products WHERE shop_id IS NULL'),
    missingItemIds: await count(`SELECT count(*) AS n FROM products WHERE sku ~ '${DZ}' AND daraz_item_id IS NULL`),
    missingSkuIds: await count(`SELECT count(*) AS n FROM product_variants WHERE sku ~ '${DZ}' AND daraz_sku_id IS NULL`),
    // The house shop's oldest product, which today is still a product with no shop.
    oldestProductAt: (await one('SELECT min(created_at) AS at FROM products WHERE shop_id IS NULL OR shop_id = $1', [house?.id ?? null]))?.at ?? null,
  }
}

const s = n => (n === 1 ? '' : 's')

// Each settings statement repeats "only where the backfill time is empty", so two runs at the same
// moment cannot both write, and each writes that time itself: there is no separate "done" marker.
const run = {
  async 'house-settings'({ publicSince }, state) {
    const r = await db.query(
      `UPDATE shops SET listed = true, public_since = COALESCE($2::timestamp, now()), catalog_sync = true, tier = $3::"ShopTier",
              daily_order_limit = NULL, price_percent = 0, catalog_backfilled_at = now(), updated_at = now()
        WHERE id = $1 AND catalog_backfilled_at IS NULL`,
      [state.house.id, publicSince, HOUSE_TIER])
    return r.rowCount
      ? `${HOUSE_SHOP_SLUG}: listed, catalog copying on, tier ${HOUSE_TIER}, no daily limit, public since ${(publicSince ?? new Date()).toISOString().slice(0, 10)}`
      : `${HOUSE_SHOP_SLUG}: settings were already written`
  },
  async 'mirror-settings'(_, state) {
    const r = await db.query(
      `UPDATE shops SET listed = false, catalog_sync = false, catalog_backfilled_at = now(), updated_at = now()
        WHERE id = $1 AND catalog_backfilled_at IS NULL`, [state.mirror.id])
    return r.rowCount ? `${MIRROR_SHOP_SLUG}: not listed, catalog copying off` : `${MIRROR_SHOP_SLUG}: settings were already written`
  },
  async 'assign-products'(_, state) {
    const r = await db.query('UPDATE products SET shop_id = $1 WHERE shop_id IS NULL', [state.house.id])
    return `gave ${r.rowCount} product${s(r.rowCount)} to ${HOUSE_SHOP_SLUG}`
  },
  async 'fill-daraz-ids'() {
    const p = await db.query(`UPDATE products SET daraz_item_id = substring(sku from 4) WHERE sku ~ '${DZ}' AND daraz_item_id IS NULL`)
    const v = await db.query(`UPDATE product_variants SET daraz_sku_id = substring(sku from 4) WHERE sku ~ '${DZ}' AND daraz_sku_id IS NULL`)
    return `filled the Daraz item id of ${p.rowCount} product${s(p.rowCount)} and the Daraz SKU id of ${v.rowCount} variant${s(v.rowCount)}`
  },
}

const describe = a =>
  a.type === 'house-settings' ? `write ${HOUSE_SHOP_SLUG}'s settings (public since ${a.publicSince ? a.publicSince.toISOString().slice(0, 10) : 'now'})`
  : a.type === 'mirror-settings' ? `write ${MIRROR_SHOP_SLUG}'s settings`
  : a.type === 'assign-products' ? `give ${a.count} product${s(a.count)} to ${HOUSE_SHOP_SLUG}`
  : `fill the Daraz ids of ${a.products} product${s(a.products)} and ${a.variants} variant${s(a.variants)}`

async function report() {
  const rows = (await db.query(
    `SELECT s.slug, count(p.id) AS n FROM shops s LEFT JOIN products p ON p.shop_id = s.id GROUP BY s.slug ORDER BY s.slug`)).rows
  console.log(`products per shop: ${rows.map(r => `${r.slug} ${r.n}`).join(', ') || 'no shops'}`)
  const none = await count('SELECT count(*) AS n FROM products WHERE shop_id IS NULL')
  console.log(`products with no shop: ${none}`)
  return none
}

async function main() {
  await db.query('BEGIN')
  // One backfill at a time: a second run waits here and then finds nothing to do.
  await db.query(`SELECT pg_advisory_xact_lock(hashtext('vendor-catalog-assign-products'))`)
  const state = await readState()
  const actions = planAssignment(state)

  if (actions[0]?.type === 'nothing') {
    await db.query('ROLLBACK')
    console.log(actions[0].reason)
    return
  }
  if (DRY_RUN) {
    await db.query('ROLLBACK')
    console.log(actions.length ? `dry run, would: ${actions.map(describe).join('; ')}` : 'nothing to do')
    await report()
    return
  }
  if (!actions.length) {
    await db.query('ROLLBACK')
    console.log('nothing to do')
    await report()
    return
  }
  for (const action of actions) console.log(`- ${await run[action.type](action, state)}`)
  const left = planAssignment(await readState())
  if (left.length) {
    await db.query('ROLLBACK')
    throw new Error(`rolled back, nothing was written: after the run this was still to do: ${left.map(describe).join('; ')}`)
  }
  await db.query('COMMIT')
  // What was planned is written. A product created meanwhile is said, and is not a failure.
  const warning = leftoverWarning(await report())
  if (warning) console.log(warning)
}

try {
  await main()
} catch (err) {
  try { await db.query('ROLLBACK') } catch { /* the connection is gone */ }
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
