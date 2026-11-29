/**
 * Refreshes every product's stored ranking score, each shop's product count and rating, and the
 * first public moment of any shop that is public and has none.
 *
 *   node scripts/catalog/rank-refresh.mjs              write what moved
 *   node scripts/catalog/rank-refresh.mjs --dry-run    count only, write nothing
 *
 * It talks to the database only: no Daraz call, no token. The work is refreshRanks in
 * rank-refresh-lib.mjs, which the catalog jobs and the admin routes call too. This file connects
 * and exits at top level, so nothing but the command line may load it.
 */
import { useUtc } from '../daraz/utc.mjs'
import { config } from 'dotenv'
import pg from 'pg'
import { refreshRanks } from './rank-refresh-lib.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')

const url = (process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '').replace(/\?.*$/, '')
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }
const db = new pg.Client({ connectionString: url })
await db.connect()
await useUtc(db)

let exitCode = 0
try {
  const { products, changed, shops, stamped } = await refreshRanks(db, { dryRun: DRY_RUN })
  console.log(
    `Rank refresh ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${DRY_RUN ? ' (dry run, nothing written)' : ''}: ` +
    `products: ${products}, changed: ${changed}, shops: ${shops}, stamped: ${stamped}`)
} catch (err) {
  exitCode = 1
  console.error(`Rank refresh FAILED: ${err.message}`)
}

await db.end()
process.exit(exitCode)
