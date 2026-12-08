/**
 * Daraz → website catalog copy for every mirrored shop except the house shop (daily-sync.mjs does that one).
 * Shops run one after another: they share one app key. One shop failing does not stop the next.
 *
 *   node scripts/daraz/catalog-sync.mjs                               every connected shop with catalog copying on
 *   node scripts/daraz/catalog-sync.mjs --dry-run                     report only
 *   node scripts/daraz/catalog-sync.mjs --shop <slug>                 one shop
 *   node scripts/daraz/catalog-sync.mjs --shop <slug> --accept-shrink one run that accepts a much smaller catalog
 *   node scripts/daraz/catalog-sync.mjs --shop <slug> --fixture <file>   developer machines only: read the catalog from a file
 *   node scripts/daraz/catalog-sync.mjs --stock-only [--shop <slug>]  only the two stock statements: nothing is created,
 *                                                                     renamed, repriced, hidden or shown (job "catalog-stock")
 *
 * It refuses to run until the house shop has been backfilled (scripts/vendor/assign-products.mjs).
 * A shop's result is written on its own row and in sync_runs (job "catalog"); nobody's phone is messaged.
 * Exit code: 0, 1 when a shop failed, 2 for a refusal.
 */
import { useUtc } from './utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { fetchProducts, fetchCategoryPaths } from './api.mjs'
import { getAccessTokenForShop } from './tokens.mjs'
import { loadControls } from './controls.mjs'
import { recordRun } from './runs.mjs'
import { houseShop, listCatalogShops, catalogShopBySlug } from './connections.mjs'
import { pickCatalogShops } from './catalog-rules.mjs'
import { withShopLock, syncShopCatalog, syncShopStock, fixtureReads, recordShopResult } from './catalog-lib.mjs'
import { RUN_LOCK_TRIES, RUN_LOCK_WAIT_MS } from './shop-lock.mjs'
import { assertLocalOnly } from '../vendor/local-only.mjs'
import { refreshRanks } from '../catalog/rank-refresh-lib.mjs'
import { copyQueuedVideos } from './video-copy-lib.mjs'

config({ path: '.env.local', quiet: true })

const has = name => process.argv.includes(name)
const valueOf = name => (has(name) ? process.argv[process.argv.indexOf(name) + 1] ?? null : null)
const DRY_RUN = has('--dry-run')
const ACCEPT_SHRINK = has('--accept-shrink')
const ONLY = valueOf('--shop')
const FIXTURE = valueOf('--fixture')
const STOCK_ONLY = has('--stock-only')
const JOB = STOCK_ONLY ? 'catalog-stock' : 'catalog'

const usage = message => { console.error(`${message}\nusage: catalog-sync.mjs [--dry-run] [--stock-only] [--shop <slug> [--accept-shrink] [--fixture <file>]]`); process.exit(2) }
if (has('--shop') && (!ONLY || ONLY.startsWith('--'))) usage('--shop needs a shop slug')
if (has('--fixture') && (!FIXTURE || FIXTURE.startsWith('--'))) usage('--fixture needs a file')
if (ACCEPT_SHRINK && !ONLY) usage('--accept-shrink needs --shop: it is one decision about one shop')
if (FIXTURE && !ONLY) usage('--fixture needs --shop')
if (STOCK_ONLY && ACCEPT_SHRINK) usage('--stock-only takes no --accept-shrink: it hides nothing')
if (FIXTURE) assertLocalOnly('a --fixture run')

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)

// The token and the two Daraz reads of a real run. A --fixture run never comes here.
async function liveReads(db, shop) {
  const accessToken = await getAccessTokenForShop(db, shop.shopId)
  return { fetchRaw: () => fetchProducts(accessToken), fetchPaths: () => fetchCategoryPaths(accessToken) }
}

// Before any lock, token or shop: until the backfill has run, "the house shop's products" is not a settled
// thing, and copying another shop's catalog beside them could double the store.
const house = await houseShop(db)
if (!house || !house.backfilled) {
  console.error('refusing: the house shop has not been backfilled. Run node scripts/vendor/assign-products.mjs first.')
  await db.end()
  process.exit(2)
}

const controls = await loadControls(db)
// A fixture run needs no Daraz connection: its one shop is looked up by slug alone.
const candidates = FIXTURE ? [await catalogShopBySlug(db, ONLY)].filter(Boolean) : await listCatalogShops(db)
const shops = pickCatalogShops(candidates, { only: ONLY })
if (shops.length === 0) {
  console.log('no shops to copy')
  await db.end()
  process.exit(0)
}

let failed = 0
let copied = 0
for (const shop of shops) {
  const startedAt = new Date()
  try {
    // The lock comes before the token: a run that cannot have the shop stops without asking Daraz for anything.
    const got = await withShopLock(db, shop.shopId, async () => {
      const reads = FIXTURE ? fixtureReads(FIXTURE) : await liveReads(db, shop)
      // A stock-only run applies the two stock statements and nothing else, and leaves the shop's own result alone.
      if (STOCK_ONLY) return syncShopStock(db, shop, { controls, dryRun: DRY_RUN, ...reads })
      // The shop was listed before the first run began: its rule is read again inside (syncShopCatalog), under this lock.
      return syncShopCatalog(db, { ...shop, houseShopId: house.shopId }, { controls, dryRun: DRY_RUN, acceptShrink: ACCEPT_SHRINK, ...reads })
    }, { tries: RUN_LOCK_TRIES, waitMs: RUN_LOCK_WAIT_MS }) // a seller's price save holds the lock for a moment: wait for it
    if (!got.locked) {
      console.log(`${shop.slug}: another catalog run or a price save for this shop is in progress`)
      continue
    }
    const { lines, changed } = got.result
    console.log(lines.join('\n'))
    if (!DRY_RUN) {
      await recordRun(db, { job: JOB, status: 'OK', changes: changed, summary: lines.join('\n'), startedAt, shopId: shop.shopId })
      copied++
    }
  } catch (err) {
    failed++
    console.error(`Daraz ${STOCK_ONLY ? 'stock' : 'catalog'} ${shop.slug} FAILED: ${err.message}`)
    if (!DRY_RUN) {
      if (!STOCK_ONLY) {
        try { await recordShopResult(db, shop.shopId, { status: 'FAILED', note: err.message }) } catch (e) { console.error(`could not write the result on the shop: ${e.message}`) }
      }
      await recordRun(db, { job: JOB, status: 'FAILED', summary: err.message, startedAt, shopId: shop.shopId })
    }
  }
}

// Once, after every shop: the ranking scores follow what was copied (a stock-only run too: stock is one of
// their inputs). Each shop's run is already
// recorded, so a failure here is logged and changes neither a status nor the exit code.
if (copied > 0) {
  try { await refreshRanks(db) } catch (err) { console.error(`rank refresh failed: ${err.message}`) }
}

// The videos the runs queued are downloaded and converted last, once, after every lock is given back: a slow
// conversion delays no catalog, and a failure is logged and changes no status. Under the switch for copying
// pictures. Never on a stock-only run (it queues nothing) or a run read from a file.
if (copied > 0 && !STOCK_ONLY && !FIXTURE && controls.copyImages) {
  try { await copyQueuedVideos(db) } catch (err) { console.error(`video copy failed: ${err.message}`) }
}

await db.end()
process.exit(failed > 0 ? 1 : 0)
