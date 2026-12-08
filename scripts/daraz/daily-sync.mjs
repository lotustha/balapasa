/**
 * Daily Daraz → website sync for the house shop (TrendWave): prices, sale prices, variants, new and delisted products.
 *
 *   node scripts/daraz/daily-sync.mjs              apply changes
 *   node scripts/daraz/daily-sync.mjs --dry-run    report only
 *   node scripts/daraz/daily-sync.mjs --apply-held also apply price moves over the 20% hold threshold
 *   node scripts/daraz/daily-sync.mjs --fixture <file> [--dry-run]   developer machines only: read the catalog from a file, not from Daraz
 *
 * The work itself is syncShopCatalog in catalog-lib.mjs, shared with catalog-sync.mjs (every other shop).
 * On a database with no house shop row it still runs, over the Daraz-copied products that have no shop.
 * Every price change is written to price_history. Alerts go to WhatsApp and/or Discord when configured (see notify.mjs).
 */
import { useUtc } from './utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { fetchProducts, fetchCategoryPaths } from './api.mjs'
import { getAccessToken } from './tokens.mjs'
import { notify } from './notify.mjs'
import { loadControls } from './controls.mjs'
import { recordRun } from './runs.mjs'
import { refreshCategoryArt } from './category-art.mjs'
import { houseShop, NO_HOUSE_SHOP } from './connections.mjs'
import { HOUSE_SHOP_SLUG } from './catalog-rules.mjs'
import { withShopLock, syncShopCatalog, fixtureReads, recordShopResult } from './catalog-lib.mjs'
import { assertLocalOnly } from '../vendor/local-only.mjs'
import { refreshRanks } from '../catalog/rank-refresh-lib.mjs'
import { copyQueuedVideos } from './video-copy-lib.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')
const APPLY_HELD = process.argv.includes('--apply-held')
const FIXTURE = process.argv.includes('--fixture') ? process.argv[process.argv.indexOf('--fixture') + 1] : null
if (process.argv.includes('--fixture')) {
  if (!FIXTURE) { console.error('usage: daily-sync.mjs --fixture <file> [--dry-run]'); process.exit(2) }
  assertLocalOnly('a --fixture run')
}

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)

// The switches from Settings → Daraz. A dry run always runs, so a switched-off sync can still be previewed.
const startedAt = new Date()
const controls = await loadControls(db)
if (!controls.websiteSync && !DRY_RUN) {
  await recordRun(db, { job: 'website', status: 'SKIPPED', summary: 'Switched off in Settings → Daraz', startedAt })
  console.log(`Daraz sync ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC: skipped, switched off in Settings → Daraz`)
  await db.end()
  process.exit(0)
}

// The token and the two Daraz reads of a real run. A --fixture run never comes here.
async function liveReads(db) {
  const accessToken = await getAccessToken(db, HOUSE_SHOP_SLUG)
  return { fetchRaw: () => fetchProducts(accessToken), fetchPaths: () => fetchCategoryPaths(accessToken) }
}

// The platform's own shop, whatever its status; without the row, the products that have no shop.
const shop = (await houseShop(db)) ?? NO_HOUSE_SHOP

let exitCode = 0
let copied = false
try {
  // One catalog run for the shop at a time: the lock comes before the token, so two runs never renew it together.
  const got = await withShopLock(db, 'house', async () => {
    const reads = FIXTURE ? fixtureReads(FIXTURE) : await liveReads(db)
    const { lines, changed } = await syncShopCatalog(db, shop, { controls, dryRun: DRY_RUN, applyHeld: APPLY_HELD, ...reads })

    if (!DRY_RUN) {
      const art = controls.categoryArt ? await refreshCategoryArt(db) : 0
      if (art) lines.push(`category pictures, icons or colours filled in on ${art} categories`)
    }

    console.log(lines.join('\n'))
    if (!DRY_RUN) await recordRun(db, { job: 'website', status: 'OK', changes: changed, summary: lines.join('\n'), startedAt })
    // A catalog read from a file is a developer's test: it never reaches the owner's phone.
    if (changed > 0 && !DRY_RUN && controls.notifyChanges && !FIXTURE) await notify(lines.join('\n'))
    copied = !DRY_RUN
  })
  if (!got.locked) console.log('another catalog run for this shop is in progress')
} catch (err) {
  exitCode = 1
  console.error(`Daraz sync FAILED: ${err.message}`)
  if (!DRY_RUN) {
    await recordRun(db, { job: 'website', status: 'FAILED', summary: err.message, startedAt })
    try { await recordShopResult(db, shop.shopId, { status: 'FAILED', note: err.message }) } catch { /* the run's own failure is what matters */ }
  }
  if (!FIXTURE) await notify(`Daraz sync FAILED: ${err.message}`)
}

// Prices, stock and products just changed, so the ranking scores follow. The run is already
// recorded: a failure here is logged and changes neither its status nor the exit code.
if (copied) {
  try { await refreshRanks(db) } catch (err) { console.error(`rank refresh failed: ${err.message}`) }
}

// The videos the run queued are downloaded and converted last, after the lock is given back and the run is
// recorded: a slow conversion delays nothing, and a failure is logged and changes neither. Under the switch
// for copying pictures (both are Daraz's media on this server). Never on a run read from a file.
if (copied && !FIXTURE && controls.copyImages) {
  try { await copyQueuedVideos(db) } catch (err) { console.error(`video copy failed: ${err.message}`) }
}

await db.end()
process.exit(exitCode)
