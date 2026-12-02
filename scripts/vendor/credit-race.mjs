/**
 * The concurrency proof of the credit ledger. Local only.
 *
 *   node scripts/vendor/credit-race.mjs [--sql <path to a credit-sql.mjs>]
 *
 * Each case makes its own vendor (RACE Vendor a to e) with a fresh top-up of Rs 1,000 and a floor of
 * Rs 500, runs many transactions at once through moveCredit, and checks what the lock promises:
 *   (a) 40 holds of Rs 50 at once: exactly 10 succeed, 30 are insufficient, available is the floor
 *   (b) one hold reference sent 20 times at once: one entry, 19 duplicates
 *   (c) with five other holds outstanding, 10 charges and 10 releases of one order at once: one writer
 *   (d) 40 mixed movements in transactions opened in a shuffled order, then run at once: the seq walk passes
 *   (e) a first top-up for a vendor with no account row, sent 5 times at once: one entry and an account
 * then reconcileAll says every race vendor is ok. A transaction that throws a database error fails
 * the script even when the counts come out right: with the lock working, nothing reaches the backstops.
 * Exits 1 on any failure. Removes its vendors at the start (leftovers) and at the end.
 *
 * --sql runs the same cases against another copy of credit-sql.mjs, to prove the script fails when
 * the lock or the settle-once rule is taken out of a scratch copy.
 */
import { config } from 'dotenv'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { assertLocalOnly, databaseUrl } from './local-only.mjs'
import { reconcile } from './credit-rules.mjs'

config({ path: '.env.local', quiet: true })
assertLocalOnly('the credit race')

const sqlArg = process.argv.indexOf('--sql')
const sqlPath = sqlArg > 0 ? path.resolve(process.argv[sqlArg + 1]) : path.resolve(import.meta.dirname, 'credit-sql.mjs')
const { moveCredit, reconcileAll, readAccount } = await import(pathToFileURL(sqlPath).href)
if (sqlArg > 0) console.log(`credit-sql: ${sqlPath}`)

const pool = new pg.Pool({ connectionString: databaseUrl(), max: 20 })
const FLOOR = 50000
const TOPUP = 100000
const LETTERS = ['a', 'b', 'c', 'd', 'e']
const vendorIdOf = letter => `race-vendor-${letter}`
const failures = []
const thrown = []

function check(label, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

/** One transaction. A refusal other than duplicate rolls back, as every caller of moveCredit must. */
async function inTx(fn, { client: given } = {}) {
  const client = given ?? await pool.connect()
  try {
    if (!given) await client.query('BEGIN')
    const result = await fn(client)
    if (result?.ok || result?.reason === 'duplicate') await client.query('COMMIT')
    else await client.query('ROLLBACK')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    thrown.push(err.message)
    return { ok: false, reason: 'threw', error: err.message }
  } finally {
    client.release()
  }
}

const SETTLED = { COMMISSION_CHARGE: ['CHARGED', 'DELIVERED'], HOLD_RELEASE: ['RELEASED', 'CANCELLED'] }

/**
 * One movement with the rows its real caller writes in the same transaction, so reconcileAll can
 * compare the ledger with orders: a hold comes with its order and vendor order (as placing a package
 * does), a charge or a release moves the vendor order's settlement (as delivering or cancelling does).
 * The order rows are inserted ON CONFLICT DO NOTHING: in (b) twenty placements of one order wait for
 * the first on its primary key and then find the hold already written.
 */
async function step(db, vendorId, kind, amountPaisa, ref) {
  const orderId = `${vendorId}:${ref}`
  const base = { vendorId, kind, amountPaisa, floorPaisa: FLOOR }
  if (kind === 'COMMISSION_HOLD') {
    await db.query(
      `INSERT INTO orders (id, order_code, total, subtotal, name, phone, address, payment_method, shop_id, updated_at)
       VALUES ($1, $1, 1000, 1000, 'RACE customer', '9800000000', 'RACE address', 'COD', $2, now()) ON CONFLICT DO NOTHING`,
      [orderId, `${vendorId}:shop`])
    await db.query(
      `INSERT INTO vendor_orders (order_id, shop_id, vendor_id, commission_base_paisa, commission_paisa, commission_detail, accept_by)
       VALUES ($1, $2, $3, $4::int, $5::int, '[]'::jsonb, now() + interval '1 day') ON CONFLICT DO NOTHING`,
      [orderId, `${vendorId}:shop`, vendorId, amountPaisa * 20, amountPaisa])
    return moveCredit(db, { ...base, refType: 'ORDER', refId: orderId })
  }
  if (SETTLED[kind]) {
    const r = await moveCredit(db, { ...base, refType: 'ORDER', refId: orderId })
    if (r.ok) {
      await db.query(`UPDATE vendor_orders SET settlement = $2, stage = $3, updated_at = now() WHERE order_id = $1`,
        [orderId, ...SETTLED[kind]])
    }
    return r
  }
  return moveCredit(db, { ...base, refType: 'RACE', refId: orderId })
}

const move = (vendorId, kind, amountPaisa, ref) => inTx(db => step(db, vendorId, kind, amountPaisa, ref))

const count = (results, pred) => results.filter(pred).length
const tally = results => {
  const t = {}
  for (const r of results) { const k = r.ok ? 'ok' : r.reason; t[k] = (t[k] ?? 0) + 1 }
  return JSON.stringify(t)
}

async function removeRaceVendors() {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL balapasa.ledger_cleanup = 'on'")
    const ids = LETTERS.map(vendorIdOf)
    await client.query('DELETE FROM vendor_credit_entries WHERE vendor_id = ANY($1::text[])', [ids])
    await client.query('DELETE FROM vendor_credit_accounts WHERE vendor_id = ANY($1::text[])', [ids])
    await client.query('DELETE FROM vendor_orders WHERE vendor_id = ANY($1::text[])', [ids])
    await client.query(`DELETE FROM orders WHERE id LIKE 'race-vendor-%' AND shop_id LIKE 'race-vendor-%'`)
    await client.query('DELETE FROM vendors WHERE id = ANY($1::text[])', [ids])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

async function makeVendor(letter, { topUp = true } = {}) {
  const id = vendorIdOf(letter)
  await pool.query(`INSERT INTO vendors (id, name, status) VALUES ($1, $2, 'ACTIVE')`, [id, `RACE Vendor ${letter}`])
  if (topUp) {
    const r = await move(id, 'TOPUP', TOPUP, 'topup')
    if (!r.ok) throw new Error(`top-up for ${id} refused: ${r.reason}`)
  }
  return id
}

const account = id => readAccount(pool, id)
const entriesOf = async (id, refId) => (await pool.query(
  `SELECT kind, amount_paisa, held_delta_paisa, balance_after_paisa, held_after_paisa, ref_id, seq::text AS seq, created_at
     FROM vendor_credit_entries WHERE vendor_id = $1 ${refId ? 'AND ref_id = $2' : ''} ORDER BY seq`, refId ? [id, refId] : [id])).rows
const asEntry = r => ({
  kind: r.kind, amountPaisa: r.amount_paisa, heldDeltaPaisa: r.held_delta_paisa, balanceAfterPaisa: r.balance_after_paisa,
  heldAfterPaisa: r.held_after_paisa, refId: r.ref_id, seq: r.seq, createdAt: r.created_at,
})
const shuffle = list => {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

async function caseA() {
  const v = await makeVendor('a')
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => move(v, 'COMMISSION_HOLD', 5000, `a:${i}`)))
  const acct = await account(v)
  check('(a) 40 holds of Rs 50: 10 succeed, 30 insufficient', count(results, r => r.ok) === 10 && count(results, r => r.reason === 'insufficient') === 30, tally(results))
  check('(a) available is exactly the floor', acct.balancePaisa - acct.heldPaisa === FLOOR, `balance ${acct.balancePaisa}, held ${acct.heldPaisa}`)
}

async function caseB() {
  const v = await makeVendor('b')
  const results = await Promise.all(Array.from({ length: 20 }, () => move(v, 'COMMISSION_HOLD', 5000, 'b:same')))
  const rows = await entriesOf(v, `${v}:b:same`)
  check('(b) one reference 20 times: one entry, 19 duplicate', rows.length === 1 && count(results, r => r.ok) === 1 && count(results, r => r.reason === 'duplicate') === 19, `${rows.length} entries, ${tally(results)}`)
}

async function caseC() {
  const v = await makeVendor('c')
  for (let i = 0; i < 5; i++) {
    const r = await move(v, 'COMMISSION_HOLD', 3000 + i * 100, `c:other${i}`)
    if (!r.ok) throw new Error(`(c) setup hold refused: ${r.reason}`)
  }
  const target = await move(v, 'COMMISSION_HOLD', 4000, 'c:target')
  if (!target.ok) throw new Error(`(c) target hold refused: ${target.reason}`)
  const before = await account(v)
  const calls = shuffle([...Array(10).fill('COMMISSION_CHARGE'), ...Array(10).fill('HOLD_RELEASE')])
  // The amount the caller passes is ignored for a settle: the hold's own amount moves.
  const results = await Promise.all(calls.map(kind => move(v, kind, 9999, 'c:target')))
  const after = await account(v)
  const settled = (await entriesOf(v, `${v}:c:target`)).filter(r => r.kind !== 'COMMISSION_HOLD')
  const others = (await entriesOf(v)).filter(r => r.ref_id.startsWith(`${v}:c:other`) && r.kind !== 'COMMISSION_HOLD')
  check('(c) 10 charges and 10 releases of one order: one writer, 19 duplicate',
    count(results, r => r.ok) === 1 && count(results, r => r.reason === 'duplicate') === 19 && settled.length === 1, `${settled.length} settle entries, ${tally(results)}`)
  check('(c) held is down by that one hold only, and never negative', before.heldPaisa - after.heldPaisa === 4000 && after.heldPaisa >= 0 && others.length === 0,
    `held ${before.heldPaisa} -> ${after.heldPaisa}, other orders settled: ${others.length}`)
}

async function caseD() {
  const v = await makeVendor('d')
  // Holds that the round below charges or releases.
  for (let i = 0; i < 10; i++) {
    const r = await move(v, 'COMMISSION_HOLD', 1000, `d:held${i}`)
    if (!r.ok) throw new Error(`(d) setup hold refused: ${r.reason}`)
  }
  const plan = []
  for (let i = 0; i < 8; i++) plan.push(['TOPUP', 2500 + i, `d:top${i}`])
  for (let i = 0; i < 8; i++) plan.push(['COMMISSION_HOLD', 1500 + i, `d:new${i}`])
  for (let i = 0; i < 5; i++) plan.push(['COMMISSION_CHARGE', 1, `d:held${i}`])
  for (let i = 5; i < 10; i++) plan.push(['HOLD_RELEASE', 1, `d:held${i}`])
  for (let i = 0; i < 4; i++) plan.push(['ADJUSTMENT', i % 2 ? -700 : 900, `d:adj${i}`])
  for (let i = 0; i < 4; i++) plan.push(['WITHDRAWAL', 1200, `d:wd${i}`])
  for (let i = 0; i < 3; i++) plan.push(['REFUND', 300, `d:ref${i}`])
  for (let i = 0; i < 3; i++) plan.push(['LATE_CHARGE', 400, `d:late${i}`])
  const results = []
  // Two rounds of 20, the pool's size: every transaction of a round is open before any of them moves.
  for (const round of [plan.slice(0, 20), plan.slice(20)].map(shuffle)) {
    const clients = []
    for (const step of shuffle(round)) {
      const client = await pool.connect()
      await client.query('BEGIN')
      await client.query('SELECT now()') // fixes the transaction's start, which is what created_at records
      clients.push([client, step])
      await new Promise(resolve => setTimeout(resolve, 2))
    }
    results.push(...await Promise.all(shuffle(clients).map(([client, [kind, amount, refId]]) =>
      inTx(db => step(db, v, kind, amount, refId), { client }))))
  }
  const rows = await entriesOf(v)
  const acct = await account(v)
  const walk = reconcile(acct, rows.map(asEntry))
  const byTime = [...rows].sort((x, y) => x.created_at - y.created_at || Number(x.seq) - Number(y.seq)).map(r => r.seq).join()
  const outOfTime = byTime !== rows.map(r => r.seq).join()
  check('(d) 40 mixed movements: the walk by seq passes', walk.ok, walk.ok ? `${tally(results)}; created_at order ${outOfTime ? 'differs from' : 'matches'} seq order` : walk.problems.join('; '))
}

async function caseE() {
  const v = await makeVendor('e', { topUp: false })
  const none = await account(v)
  const results = await Promise.all(Array.from({ length: 5 }, () => move(v, 'TOPUP', TOPUP, 'first')))
  const rows = await entriesOf(v)
  const acct = await account(v)
  check('(e) a first top-up with no account row: one entry and an account',
    none === null && rows.length === 1 && acct?.balancePaisa === TOPUP && count(results, r => r.ok) === 1,
    `account before: ${none ? 'yes' : 'none'}, entries ${rows.length}, ${tally(results)}`)
}

let exitCode = 0
try {
  await removeRaceVendors()
  for (const run of [caseA, caseB, caseC, caseD, caseE]) await run()
  const all = await reconcileAll(pool)
  const race = all.filter(r => r.vendorId.startsWith('race-vendor-'))
  const bad = race.filter(r => !r.ok)
  check(`reconcileAll: every race vendor ok (${race.length})`, race.length === 5 && bad.length === 0,
    bad.map(r => `${r.vendorId}: ${r.problems.join('; ')}`).join(' | '))
  check('no transaction threw a database error', thrown.length === 0, [...new Set(thrown)].slice(0, 3).join(' | '))
} catch (err) {
  console.error('FAIL the race stopped:', err.message)
  failures.push('stopped')
} finally {
  try { await removeRaceVendors() } catch (err) { console.error('cleanup failed:', err.message); exitCode = 1 }
  await pool.end()
}
if (failures.length) { console.log(`\n${failures.length} failed`); exitCode = 1 } else console.log('\nall cases passed')
process.exit(exitCode)
