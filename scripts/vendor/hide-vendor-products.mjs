/**
 * The rollback tool of the vendor catalog work: hides every product that belongs to a seller's
 * shop (any shop whose vendor is not the platform). The platform's own products are not touched.
 *
 *   node scripts/vendor/hide-vendor-products.mjs [--dry-run] [--production]
 *
 * Why it exists: the code from before this work shows every active product and takes orders for
 * it, whoever it belongs to. So before rolling the code back on a database that holds sellers'
 * products, hide them with this, and stop the catalog-sync.mjs cron line. After going forward
 * again, the next catalog-sync.mjs run puts back what Daraz still sells.
 *
 * Like assign-products.mjs it is meant to be usable on the live database, so anywhere that is not
 * a developer machine on a local database it asks for --production and refuses without it.
 * It talks to the database only: no Daraz call, no message to anybody.
 */
import { pathToFileURL } from 'node:url'
import { databaseUrl, localOnlyRefusal } from './local-only.mjs'

export const COUNT_SQL = `
  SELECT count(*) AS n
    FROM products p
    JOIN shops s ON s.id = p.shop_id
    JOIN vendors v ON v.id = s.vendor_id
   WHERE NOT v.is_platform AND p.is_active`

// A product with no shop is the house shop's, and `shop_id IN (...)` never matches it.
export const HIDE_SQL = `
  UPDATE products SET is_active = false, updated_at = now()
   WHERE shop_id IN (SELECT s.id FROM shops s JOIN vendors v ON v.id = s.vendor_id WHERE NOT v.is_platform)
     AND is_active`

/** Why the script must stop here, or null when it may run. Pure. */
export function runRefusal({ notLocal, production }) {
  if (notLocal === null || production) return null
  return `refusing: this is not a developer machine on a local database (${notLocal}). Pass --production to run it here.`
}

/** Counts the sellers' visible products and, unless it is a dry run, hides them. */
export async function hideVendorProducts(db, { dryRun }) {
  const found = Number((await db.query(COUNT_SQL)).rows[0].n)
  if (dryRun) return { found, hidden: 0 }
  const hidden = (await db.query(HIDE_SQL)).rowCount
  return { found, hidden }
}

async function main() {
  const { config } = await import('dotenv')
  const { default: pg } = await import('pg')
  const { useUtc } = await import('../daraz/utc.mjs')
  config({ path: '.env.local', quiet: true })

  const dryRun = process.argv.includes('--dry-run')
  const production = process.argv.includes('--production')

  const url = databaseUrl()
  if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
  let host = 'unknown host'
  try { host = new URL(url).host } catch { /* printed as unknown */ }
  console.log(`database: ${host}`)

  const refusal = runRefusal({ notLocal: localOnlyRefusal({ env: process.env, cwd: process.cwd(), url }), production })
  if (refusal) { console.error(refusal); process.exit(2) }

  const db = new pg.Client({ connectionString: url })
  await db.connect()
  try {
    await useUtc(db) // now() must land in updated_at as UTC, which is how the site reads it
    const { found, hidden } = await hideVendorProducts(db, { dryRun })
    console.log(`visible products of sellers' shops: ${found}`)
    console.log(dryRun ? `dry run, would hide ${found}; nothing was changed` : `hidden: ${hidden}`)
    if (!dryRun && hidden > 0) {
      console.log('The site shows cached pages for up to 5 minutes; a rebuild and restart clears them at once.')
    }
  } catch (err) {
    console.error(`FAILED: ${err.message}`)
    process.exitCode = 1
  } finally {
    await db.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
