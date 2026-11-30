/**
 * Fails (exit 1) when the `shops` table lacks a column the Marketplace look reads: banner,
 * page_template, accent. Every public product select reads shops.accent, so a build against a
 * database without them would serve errors. Reads only.
 *
 *   node scripts/look/check-columns.mjs                a developer machine on a local database
 *   node scripts/look/check-columns.mjs --production   the deploy workflow, before the build, for both sites
 */
import { config } from 'dotenv'
import pg from 'pg'
import { assertLocalOnly, databaseUrl } from '../vendor/local-only.mjs'
import { REQUIRED_COLUMNS, missingColumns } from './check-columns-rules.mjs'

config({ path: '.env.local', quiet: true })

if (!process.argv.includes('--production')) assertLocalOnly('the column check without --production')

const url = databaseUrl()
if (!url) { console.error('DIRECT_URL / DATABASE_URL not set'); process.exit(2) }

const db = new pg.Client({ connectionString: url })
await db.connect()
let found
try {
  const { rows } = await db.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'shops' AND column_name = ANY($1)
      ORDER BY column_name`,
    [REQUIRED_COLUMNS],
  )
  found = rows.map(r => r.column_name)
} finally {
  await db.end()
}

console.log(`shops columns found: ${found.length ? found.join(', ') : 'none of them'}`)
const missing = missingColumns(found)
if (missing.length) {
  for (const column of missing) console.error(`missing column: shops.${column}`)
  console.error('fix: run `npx prisma db push` in this folder, then deploy again')
  process.exit(1)
}
