/**
 * Creates what Prisma cannot express for vendor selling, and checks the schema a deploy needs.
 *
 *   node scripts/vendor/selling-setup.mjs [--dry-run] [--production]
 *       The CHECK constraints on vendor_credit_accounts, the trigger that makes
 *       vendor_credit_entries append-only, and a credit account for every seller that exists today.
 *       Then site-masters: products the Daraz copy did not make get master = 'SITE'.
 *       One transaction; safe to run any number of times ("nothing to do" when all is there).
 *       The store does not depend on any of it: the deploy runs it and never stops on its failure.
 *
 *   node scripts/vendor/selling-setup.mjs --check-schema [--production]
 *       Writes nothing. Prints `schema ok: N of N` and exits 0, or names each missing column or
 *       table and exits 3. The deploy runs it before the build, pushes the schema when it fails,
 *       and stops when it still fails.
 *
 * Like assign-products.mjs this is meant for the live database too, so anywhere that is not a
 * developer machine on a local database it asks for --production and refuses without it.
 */
import { config } from 'dotenv'
import pg from 'pg'
import { useUtc } from '../daraz/utc.mjs'
import { databaseUrl, localOnlyRefusal } from './local-only.mjs'
import {
  planSetup, missingSchema, REQUIRED_SCHEMA, TRIGGER_NAME, triggerSql, requiredNames, setupReport,
  VENDORS_WITHOUT_ACCOUNT_SQL, CREATE_ACCOUNTS_SQL, SITE_MASTERS_COUNT_SQL, SITE_MASTERS_SQL,
} from './selling-setup-plan.mjs'

config({ path: '.env.local', quiet: true })

const DRY_RUN = process.argv.includes('--dry-run')
const PRODUCTION = process.argv.includes('--production')
const CHECK_SCHEMA = process.argv.includes('--check-schema')
// Two runs at once (two sites on one database server share nothing, but a hand run beside a deploy
// might): the second waits for the first, then finds nothing to do.
const LOCK_KEY = 'balapasa.selling-setup'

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

async function checkSchema() {
  const tables = [...new Set(REQUIRED_SCHEMA.map(r => r.table))]
  const { rows } = await db.query(
    `SELECT table_name AS table, column_name AS column FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ANY($1)`, [tables])
  const missing = missingSchema(rows, REQUIRED_SCHEMA)
  if (missing.length === 0) {
    console.log(`schema ok: ${REQUIRED_SCHEMA.length} of ${REQUIRED_SCHEMA.length}`)
    console.log(`checked: ${requiredNames(REQUIRED_SCHEMA).join(', ')}`)
    return 0
  }
  for (const name of missing) console.error(`missing: ${name}`)
  console.error(`schema not pushed: run npx prisma db push (${REQUIRED_SCHEMA.length - missing.length} of ${REQUIRED_SCHEMA.length} present)`)
  return 3
}

async function readState() {
  const { rows: [t] } = await db.query(
    `SELECT to_regclass('vendor_credit_accounts') IS NOT NULL AS accounts,
            to_regclass('vendor_credit_entries') IS NOT NULL AS entries`)
  const tables = { accounts: t.accounts, entries: t.entries }
  if (!tables.accounts || !tables.entries) return { tables, checks: [], trigger: false, vendorsWithoutAccount: 0 }
  const checks = (await db.query(
    `SELECT conname FROM pg_constraint WHERE conrelid = 'vendor_credit_accounts'::regclass AND contype = 'c'`)).rows.map(r => r.conname)
  const trigger = (await db.query(
    `SELECT 1 FROM pg_trigger WHERE tgrelid = 'vendor_credit_entries'::regclass AND tgname = $1 AND NOT tgisinternal`,
    [TRIGGER_NAME])).rowCount > 0
  const vendorsWithoutAccount = Number((await db.query(VENDORS_WITHOUT_ACCOUNT_SQL)).rows[0].n)
  // products.master comes with a later push than the credit tables: on a database without it the count is
  // not read (the statement would fail and take the whole setup with it), and site-masters is not planned.
  const hasMaster = (await db.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'products' AND column_name = 'master'`)).rowCount > 0
  const siteMasters = hasMaster ? Number((await db.query(SITE_MASTERS_COUNT_SQL)).rows[0].n) : undefined
  return { tables, checks, trigger, vendorsWithoutAccount, siteMasters }
}

async function apply(action) {
  if (action.type === 'add-check') {
    await db.query(`ALTER TABLE vendor_credit_accounts ADD CONSTRAINT ${action.name} CHECK (${action.sql})`)
    return `added check ${action.name} (${action.sql})`
  }
  if (action.type === 'add-trigger') {
    await db.query(triggerSql())
    return `added trigger ${TRIGGER_NAME} on vendor_credit_entries`
  }
  if (action.type === 'create-accounts') {
    const { rowCount } = await db.query(CREATE_ACCOUNTS_SQL)
    return `created ${rowCount} credit account(s)`
  }
  if (action.type === 'site-masters') {
    let changed = 0
    for (const sql of SITE_MASTERS_SQL) changed += (await db.query(sql)).rowCount
    return `site-masters: marked ${changed} product(s) the Daraz copy did not make as SITE`
  }
  throw new Error(`unknown action ${action.type}`)
}

async function setup() {
  await useUtc(db) // now() lands in updated_at as UTC, which is how the site reads it
  await db.query('BEGIN')
  try {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK_KEY])
    const state = await readState()
    for (const line of setupReport(state)) console.log(line)
    const actions = planSetup(state)
    if (actions.length === 1 && actions[0].type === 'nothing') {
      console.log(`nothing to do: ${actions[0].reason}`)
      await db.query('ROLLBACK')
      return 0
    }
    if (actions.length === 0) {
      console.log('nothing to do: the checks, the trigger, every seller\'s account and every product\'s master are there')
      await db.query('ROLLBACK')
      return 0
    }
    if (DRY_RUN) {
      for (const a of actions) console.log(`would: ${a.type}${a.name ? ` ${a.name}` : ''}${a.count !== undefined ? ` (${a.count})` : ''}`)
      console.log('dry run: nothing written')
      await db.query('ROLLBACK')
      return 0
    }
    for (const a of actions) console.log(await apply(a))
    await db.query('COMMIT')
    console.log('done')
    return 0
  } catch (err) {
    try { await db.query('ROLLBACK') } catch { /* the connection is gone */ }
    throw err
  }
}

try {
  process.exitCode = CHECK_SCHEMA ? await checkSchema() : await setup()
} catch (err) {
  console.error(`FAILED: ${err.message}`)
  process.exitCode = 1
} finally {
  await db.end()
}
