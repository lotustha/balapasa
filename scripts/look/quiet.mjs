/**
 * Keeps a developer's test order, cancel or password reset from sending anything, and puts
 * stock back afterwards.
 *
 *   node scripts/look/quiet.mjs park                     set the sending keys aside; exit 1 while anything could still send
 *   node scripts/look/quiet.mjs restore [--stock <file>] put the keys back; with --stock, every product's stock as the file says
 *   node scripts/look/quiet.mjs status                   which keys are set aside
 *
 * `park` does what the isolation check's quietOrders() does, with the same names: it renames the
 * app_settings keys of PARK_KEYS (scripts/vendor/isolation-rules.mjs) with PARKED_PREFIX, then
 * prints quietRefusal(): while that is not null (a WhatsApp, push or notify credential still
 * live in .env.local) it exits 1, and the step that called it does not go on. The keys stay set
 * aside in that case: run `restore`. It also writes the stock of every product and variant to
 * .superpowers/sdd/2026-11-30-marketplace-look/stock-before.json, unless that file is already
 * there (it then holds the stock from before the first park, which is the one to go back to).
 * `restore --stock <file>` deletes that default file once the stock is back.
 *
 * If piece 4's scripts/vendor/quiet.mjs exists, this runs that one with the same arguments.
 *
 * Local only (assertLocalOnly).
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { config } from 'dotenv'
import pg from 'pg'
import { assertLocalOnly, databaseUrl } from '../vendor/local-only.mjs'
import { PARK_KEYS, PARKED_PREFIX, quietRefusal } from '../vendor/isolation-rules.mjs'

const PIECE4 = 'scripts/vendor/quiet.mjs'
if (fs.existsSync(PIECE4)) {
  const run = spawnSync(process.execPath, [PIECE4, ...process.argv.slice(2)], { stdio: 'inherit' })
  process.exit(run.status ?? 1)
}

config({ path: '.env.local', quiet: true })
assertLocalOnly('quiet')

const SCRATCH = '.superpowers/sdd/2026-11-30-marketplace-look'
export const STOCK_FILE = path.join(SCRATCH, 'stock-before.json')
const argv = process.argv.slice(2)
const mode = argv[0]
const arg = name => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null)
if (!['park', 'restore', 'status'].includes(mode)) {
  console.error('usage: quiet.mjs park | restore [--stock <file>] | status')
  process.exit(2)
}

const db = new pg.Client({ connectionString: databaseUrl() })
await db.connect()
const keys = async () => (await db.query('SELECT key FROM app_settings')).rows.map(r => r.key)
const parked = async () => (await keys()).filter(k => k.startsWith(PARKED_PREFIX)).map(k => k.slice(PARKED_PREFIX.length))

try {
  if (mode === 'park') {
    await db.query(`UPDATE app_settings SET key = '${PARKED_PREFIX}' || key WHERE key = ANY($1::text[])`, [PARK_KEYS])
    if (!fs.existsSync(STOCK_FILE)) {
      const products = (await db.query('SELECT id, stock FROM products ORDER BY id')).rows
      const variants = (await db.query('SELECT id, stock FROM product_variants ORDER BY id')).rows
      fs.mkdirSync(SCRATCH, { recursive: true })
      fs.writeFileSync(STOCK_FILE, JSON.stringify({ at: new Date().toISOString(), products, variants }))
      console.log(`stock of ${products.length} products and ${variants.length} variants written to ${STOCK_FILE}`)
    } else {
      console.log(`${STOCK_FILE} is already there and is kept: it is the stock from before the first park`)
    }
    console.log(`parked: ${(await parked()).join(', ') || 'none'}`)
    const refusal = quietRefusal({ env: process.env, settingKeys: await keys() })
    if (refusal) {
      console.error(`refusing: ${refusal}. Do not place, cancel or re-status an order. The keys stay parked: run quiet.mjs restore.`)
      process.exitCode = 1
    } else {
      console.log('quiet: nothing configured here can send an order message')
    }
  } else if (mode === 'restore') {
    // A key is put back only when nothing has taken its name since (the same rule as the isolation check).
    await db.query(
      `UPDATE app_settings SET key = substr(key, ${PARKED_PREFIX.length + 1})
        WHERE key LIKE '${PARKED_PREFIX}%' AND substr(key, ${PARKED_PREFIX.length + 1}) NOT IN (SELECT key FROM app_settings)`)
    const left = await parked()
    if (left.length) console.error(`still parked (a key of that name exists again): ${left.join(', ')}`)
    const file = arg('--stock')
    if (file) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      await db.query('BEGIN')
      let changed = 0
      for (const [table, rows] of [['products', saved.products ?? []], ['product_variants', saved.variants ?? []]]) {
        for (const row of rows) {
          const r = await db.query(`UPDATE ${table} SET stock = $2 WHERE id = $1 AND stock <> $2`, [row.id, row.stock])
          changed += r.rowCount
        }
      }
      await db.query('COMMIT')
      console.log(`stock put back from ${file}: ${changed} row${changed === 1 ? '' : 's'} changed`)
      if (path.resolve(file) === path.resolve(STOCK_FILE)) fs.rmSync(STOCK_FILE)
    }
    const now = await keys()
    console.log(`restored: ${PARK_KEYS.filter(k => now.includes(k)).join(', ') || 'none was parked'}`)
    if (left.length) process.exitCode = 1
  } else {
    const now = await keys()
    for (const key of PARK_KEYS) {
      console.log(`${key}: ${now.includes(PARKED_PREFIX + key) ? 'parked' : now.includes(key) ? 'live' : 'not set'}`)
    }
  }
} catch (err) {
  try { await db.query('ROLLBACK') } catch { /* nothing open */ }
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
