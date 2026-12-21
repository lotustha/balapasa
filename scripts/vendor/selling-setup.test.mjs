import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {
  planSetup, missingSchema, REQUIRED_SCHEMA, CHECKS, TRIGGER_NAME,
  VENDORS_WITHOUT_ACCOUNT_SQL, CREATE_ACCOUNTS_SQL, triggerSql,
  SITE_MASTERS_COUNT_SQL, SITE_MASTERS_SQL,
} from './selling-setup-plan.mjs'

const fresh = { tables: { accounts: true, entries: true }, checks: [], trigger: false, vendorsWithoutAccount: 3 }
const done = { tables: { accounts: true, entries: true }, checks: CHECKS.map(c => c.name), trigger: true, vendorsWithoutAccount: 0 }

test('before the schema is pushed the only action is nothing', () => {
  for (const tables of [{ accounts: false, entries: true }, { accounts: true, entries: false }, { accounts: false, entries: false }]) {
    const actions = planSetup({ ...fresh, tables })
    assert.equal(actions.length, 1)
    assert.equal(actions[0].type, 'nothing')
    assert.ok(actions[0].reason.length > 0)
  }
})

test('a fresh database gets three checks, the trigger and an account per seller', () => {
  const actions = planSetup(fresh)
  assert.deepEqual(actions.filter(a => a.type === 'add-check').map(a => a.name),
    ['vendor_credit_balance_nonneg', 'vendor_credit_held_nonneg', 'vendor_credit_covers_held'])
  assert.deepEqual(actions.filter(a => a.type === 'add-check').map(a => a.sql),
    ['balance_paisa >= 0', 'held_paisa >= 0', 'balance_paisa >= held_paisa'])
  assert.equal(actions.filter(a => a.type === 'add-trigger').length, 1)
  assert.deepEqual(actions.find(a => a.type === 'create-accounts'), { type: 'create-accounts', count: 3 })
  assert.equal(actions.length, 5)
})

test('a second run plans nothing', () => {
  assert.deepEqual(planSetup(done), [])
})

test('one missing check is added alone', () => {
  const actions = planSetup({ ...done, checks: ['vendor_credit_balance_nonneg', 'vendor_credit_covers_held'] })
  assert.deepEqual(actions, [{ type: 'add-check', name: 'vendor_credit_held_nonneg', sql: 'held_paisa >= 0' }])
})

test('the platform vendor gets no account', () => {
  assert.match(VENDORS_WITHOUT_ACCOUNT_SQL, /NOT\s+v?\.?is_platform/)
  assert.match(CREATE_ACCOUNTS_SQL, /NOT\s+v?\.?is_platform/)
  assert.match(CREATE_ACCOUNTS_SQL, /ON CONFLICT[^;]*DO NOTHING/)
})

test('the trigger refuses update and delete unless the cleanup setting is on', () => {
  const sql = triggerSql()
  assert.ok(sql.includes(TRIGGER_NAME))
  assert.match(sql, /BEFORE UPDATE OR DELETE ON vendor_credit_entries/)
  assert.ok(sql.includes("current_setting('balapasa.ledger_cleanup', true)"))
  assert.match(sql, /RAISE EXCEPTION/)
})

const present = cols => cols.map(name => { const [table, column] = name.split('.'); return { table, column } })
const everything = present([
  ...REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : `${r.table}.id`),
])

test('a database without orders.shop_id is reported as missing it by name', () => {
  const missing = missingSchema(everything.filter(p => !(p.table === 'orders' && p.column === 'shop_id')), REQUIRED_SCHEMA)
  assert.deepEqual(missing, ['orders.shop_id'])
})

test('a missing table is reported by its name alone', () => {
  const missing = missingSchema(everything.filter(p => p.table !== 'vendor_withdrawals'), REQUIRED_SCHEMA)
  assert.deepEqual(missing, ['vendor_withdrawals'])
})

test('a database with everything reports nothing missing', () => {
  assert.deepEqual(missingSchema(everything, REQUIRED_SCHEMA), [])
})

test('the required schema names what this code needs, and the blacklist it sits on', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  for (const name of [
    'orders.shop_id', 'orders.checkout_id', 'orders.package_no', 'orders.package_count',
    'products.sold_out_here_at', 'shops.selling_since', 'shops.delivers_to', 'vendors.commission_bps',
    'vendor_orders', 'shipments', 'vendor_credit_accounts', 'vendor_credit_entries', 'vendor_top_ups',
    'vendor_withdrawals', 'category_commissions', 'commission_changes', 'vendor_credit_accounts.stop_noticed_at',
    'products.blocked_at', 'shops.banned_at', 'vendors.banned_at',
    'product_blocks', 'shop_bans', 'vendor_bans', 'blocked_identities',
  ]) assert.ok(names.includes(name), name)
  assert.equal(new Set(names).size, names.length, 'no name twice')
})

test('the required schema names the margin over Daraz columns', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  for (const name of [
    'products.daraz_price', 'products.daraz_sale_price', 'products.daraz_price_at', 'products.price_rule', 'products.price_rule_value',
    'product_variants.daraz_price',
  ]) assert.ok(names.includes(name), name)
})

test('the required schema names a seller shop\'s price rule columns', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  for (const name of ['shops.price_rule', 'shops.price_amount', 'product_variants.daraz_regular_price', 'product_variants.attached_at', 'products.price_rule_at']) assert.ok(names.includes(name), name)
})

test('the required schema names the product video columns, and nothing else was added', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  for (const name of ['products.video_poster', 'products.video_status', 'products.video_pending', 'products.video_source', 'products.video_attempts', 'products.video_attempt_at']) assert.ok(names.includes(name), name)
  // Every one is in schema.prisma under that column name, nullable: an additive push.
  const schema = fs.readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8')
  for (const column of ['video_poster', 'video_status', 'video_pending', 'video_source']) {
    const line = schema.split(/\r?\n/).find(l => l.includes(`@map("${column}")`)) ?? ''
    assert.match(line, /^ {2}video[A-Z][a-z]+ +String\? +@map\(/, column)
  }
  // The Daraz copy's tries: nullable too, with no default, so adding them rewrites no row.
  const lineOf = column => schema.split(/\r?\n/).find(l => l.includes(`@map("${column}")`)) ?? ''
  assert.match(lineOf('video_attempts'), /^ {2}videoAttempts +Int\? +@map\(/)
  assert.match(lineOf('video_attempt_at'), /^ {2}videoAttemptAt +DateTime\? +@map\(/)
  // 42 before, 5 for the seller price rule, 6 for the video, and 8 for the shop modes: the six shops
  // columns (holiday_start, holiday_end, maintenance_since, maintenance_until, maintenance_by,
  // maintenance_note) and the tables shop_holidays and shop_maintenances.
  // Then 3 for sponsored positions (sponsored_slots, sponsored_bookings, sponsored_booking_days).
  // Then 3 for the chat bot (conversations.bot_state, messages.sender, bot_usage).
  // Then 1 for the chat bubble's message id (messages.client_id).
  // Then 4 for chat bot stage 2 (conversations.wa_jid, conversations.wa_opt_out_at, orders.wa_told_status,
  // orders.wa_told_at).
  // Then 2 for the per-shop feature switches (shop_features, shop_feature_changes).
  // Then 8 for the seller product editor (products.master, the five review columns, products.pending_edit,
  // shops.product_limit).
  assert.equal(REQUIRED_SCHEMA.length, 82)
})

test('the required schema names the chat bot columns and table', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  for (const name of ['conversations.bot_state', 'messages.sender', 'bot_usage']) assert.ok(names.includes(name), name)
})

test('the required schema names the chat message client id, nullable with no default and unique per conversation', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  assert.ok(names.includes('messages.client_id'))
  const text = fs.readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8')
  const line = text.split(/\r?\n/).find(l => l.includes('@map("client_id")')) ?? ''
  assert.match(line, /^ {2}clientId +String\? +@map\("client_id"\)$/)
  assert.match(text, /@@unique\(\[conversationId, clientId\], map: "messages_conversation_id_client_id_key"\)/)
})

test('the required schema names the shop mode columns and tables, every column nullable with no default', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  const columns = ['holiday_start', 'holiday_end', 'maintenance_since', 'maintenance_until', 'maintenance_by', 'maintenance_note']
  for (const name of [...columns.map(c => `shops.${c}`), 'shop_holidays', 'shop_maintenances']) assert.ok(names.includes(name), name)
  // An additive push: adding them rewrites no row of shops.
  const text = fs.readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8')
  for (const column of columns) {
    const line = text.split(/\r?\n/).find(l => l.includes(`@map("${column}")`)) ?? ''
    assert.match(line, /^ {2}(holiday|maintenance)[A-Z][a-z]+ +(String|DateTime)\? +@map\(/, column)
    assert.doesNotMatch(line, /@default/, column)
  }
  assert.match(text, /@@map\("shop_holidays"\)/)
  assert.match(text, /@@map\("shop_maintenances"\)/)
})

test('the required schema names who owns a product, the review columns and the shop\'s product limit', () => {
  const names = REQUIRED_SCHEMA.map(r => r.column ? `${r.table}.${r.column}` : r.table)
  const products = ['master', 'review_state', 'review_note', 'reviewed_at', 'reviewed_by', 'submitted_at', 'pending_edit']
  for (const name of [...products.map(c => `products.${c}`), 'shops.product_limit']) assert.ok(names.includes(name), name)
  // An additive push. Every column is nullable with no default, except master: NOT NULL with a constant
  // default, which Postgres adds without rewriting a row and Prisma pushes without a question.
  const text = fs.readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8')
  const lineOf = re => text.split(/\r?\n/).find(l => re.test(l)) ?? ''
  assert.match(lineOf(/^ {2}master /), /^ {2}master +String +@default\("DARAZ"\)$/)
  assert.match(lineOf(/@map\("review_state"\)/), /^ {2}reviewState +String\? +@map\("review_state"\)$/)
  assert.match(lineOf(/@map\("review_note"\)/), /^ {2}reviewNote +String\? +@map\("review_note"\) @db\.Text$/)
  assert.match(lineOf(/@map\("reviewed_at"\)/), /^ {2}reviewedAt +DateTime\? +@map\("reviewed_at"\)$/)
  assert.match(lineOf(/@map\("reviewed_by"\)/), /^ {2}reviewedBy +String\? +@map\("reviewed_by"\)$/)
  assert.match(lineOf(/@map\("submitted_at"\)/), /^ {2}submittedAt +DateTime\? +@map\("submitted_at"\)$/)
  assert.match(lineOf(/@map\("pending_edit"\)/), /^ {2}pendingEdit +Json\? +@map\("pending_edit"\)$/)
  assert.match(lineOf(/@map\("product_limit"\)/), /^ {2}productLimit +Int\? +@map\("product_limit"\)$/)
  assert.match(text, /^ {2}@@index\(\[reviewState\]\)$/m)
})

// ── Who owns a row (seller product editor, Task 1) ──────────────────────────

test('site-masters is planned when rows need it, and not otherwise', () => {
  assert.deepEqual(planSetup({ ...done, siteMasters: 7 }), [{ type: 'site-masters', count: 7 }])
  assert.deepEqual(planSetup({ ...done, siteMasters: 0 }), [])
  // A state read before the column exists carries no count: nothing is planned.
  assert.deepEqual(planSetup(done), [])
  // It comes last, after the credit setup.
  const actions = planSetup({ ...fresh, siteMasters: 2 })
  assert.equal(actions.length, 6)
  assert.deepEqual(actions.at(-1), { type: 'site-masters', count: 2 })
  // Before the schema is pushed nothing is planned at all.
  assert.deepEqual(planSetup({ ...fresh, siteMasters: 2, tables: { accounts: false, entries: true } }).map(a => a.type), ['nothing'])
})

test('site-masters marks only rows the Daraz copy did not make', () => {
  assert.equal(SITE_MASTERS_SQL.length, 2)
  assert.equal(SITE_MASTERS_SQL[0],
    "UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS DISTINCT FROM NULL AND sku NOT LIKE 'DZ-%' AND daraz_item_id IS NULL")
  assert.equal(SITE_MASTERS_SQL[1],
    "UPDATE products SET master = 'SITE' WHERE master = 'DARAZ' AND sku IS NULL AND daraz_item_id IS NULL")
  // Every statement, and the count, leaves a row with a Daraz item id alone and only ever turns DARAZ into SITE:
  // a second run finds nothing, and a row made SITE is never turned back.
  for (const sql of [...SITE_MASTERS_SQL, SITE_MASTERS_COUNT_SQL]) {
    assert.match(sql, /master = 'DARAZ'/)
    assert.match(sql, /daraz_item_id IS NULL/)
    assert.doesNotMatch(sql, /SET master = 'DARAZ'/)
    assert.doesNotMatch(sql, /review_state|is_active|blocked_at/)
  }
  assert.match(SITE_MASTERS_COUNT_SQL, /sku IS NULL OR sku NOT LIKE 'DZ-%'/)
})

test('the setup reports the rows that need site-masters only when it read the column', () => {
  assert.deepEqual(setupReport({ ...done, siteMasters: 4 }).at(-1), 'missing: master SITE on 4 product(s) the Daraz copy did not make')
  assert.deepEqual(setupReport({ ...done, siteMasters: 0 }).at(-1), 'present: master SITE on every product the Daraz copy did not make')
  assert.equal(setupReport(done).length, 5)
})

test('the setup script reads the count only when products.master exists, and never stops a deploy', () => {
  const script = fs.readFileSync(new URL('./selling-setup.mjs', import.meta.url), 'utf8')
  assert.match(script, /column_name = 'master'/)
  assert.match(script, /action\.type === 'site-masters'/)
  assert.match(script, /for \(const sql of SITE_MASTERS_SQL\)/)
  const workflow = fs.readFileSync(new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8')
  assert.match(workflow, /node scripts\/vendor\/selling-setup\.mjs --production \|\| echo "::warning::/)
})

test('the seeds remove the seed vendors\' credit rows before the vendors, under the cleanup setting, table by table', () => {
  const seed = fs.readFileSync(new URL('./seed-catalog.mjs', import.meta.url), 'utf8')
  const remove = seed.slice(seed.indexOf('async function remove()'))
  const at = needle => { const i = remove.indexOf(needle); assert.ok(i >= 0, needle); return i }
  const vendors = at('DELETE FROM vendors')
  const cleanup = at("SET LOCAL balapasa.ledger_cleanup = 'on'")
  const entries = at('DELETE FROM vendor_credit_entries')
  assert.ok(cleanup < entries && entries < vendors)
  assert.ok(entries < at('DELETE FROM vendor_withdrawals'))
  assert.ok(at('DELETE FROM vendor_withdrawals') < at('DELETE FROM vendor_top_ups'))
  assert.ok(at('DELETE FROM vendor_top_ups') < at('DELETE FROM vendor_credit_accounts'))
  assert.ok(at('DELETE FROM vendor_credit_accounts') < vendors)
  // A database from before this task has none of these tables: every statement asks first.
  for (const table of ['vendor_credit_entries', 'vendor_withdrawals', 'vendor_top_ups', 'vendor_credit_accounts']) {
    assert.ok(remove.includes(`'${table}'`), `${table} is looked up before it is deleted from`)
  }
  assert.match(remove, /to_regclass/)
})

// ── Source-reading schema.prisma ────────────────────────────────────────────

const schema = fs.readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

/** The block of the model mapped to this table, or null. */
function modelOf(table) {
  for (const m of schema.matchAll(/^model \w+ \{\n([\s\S]*?)^\}/gm)) {
    if (m[1].includes(`@@map("${table}")`)) return m[1]
  }
  return null
}

// Every table this plan adds across its three phases, and the four of the admin blacklist that
// this branch sits on (piece 4's Task 33 is dropped in favour of them).
const PLAN_TABLES = [
  'vendor_orders', 'shipments', 'vendor_credit_accounts', 'vendor_credit_entries', 'vendor_top_ups',
  'vendor_withdrawals', 'category_commissions', 'commission_changes',
  'shop_courier_accounts', 'shipment_events', 'shop_scores',
  'sponsored_slots', 'sponsored_bookings', 'sponsored_booking_days',
  'product_blocks', 'shop_bans', 'vendor_bans', 'blocked_identities',
]

test('every table this plan adds is in REQUIRED_SCHEMA once its model exists', () => {
  const tables = new Set(REQUIRED_SCHEMA.filter(r => !r.column).map(r => r.table))
  for (const table of PLAN_TABLES) {
    if (modelOf(table) !== null) assert.ok(tables.has(table), `${table} has a model but is not in REQUIRED_SCHEMA`)
  }
})

test('every required table and column exists in schema.prisma under that name', () => {
  for (const r of REQUIRED_SCHEMA) {
    const body = modelOf(r.table)
    assert.ok(body !== null, `no model maps to ${r.table}`)
    // A column is mapped by name, or is a field whose name is already the column's (messages.sender).
    if (r.column) {
      const bare = body.split(/\r?\n/).some(l => new RegExp(`^ +${r.column} +\\S`).test(l) && !l.includes('@map('))
      assert.ok(body.includes(`@map("${r.column}")`) || bare, `${r.table}.${r.column} is not mapped`)
    }
  }
})

test('no unique constraint is added to orders, shops, vendors or products', () => {
  // A unique on a table that has rows makes `prisma db push` stop for confirmation.
  const order = modelOf('orders')
  for (const column of ['shop_id', 'checkout_id', 'package_no', 'package_count']) {
    const line = order.split('\n').find(l => l.includes(`@map("${column}")`))
    assert.ok(line && !line.includes('@unique'), column)
  }
  for (const table of ['orders', 'shops', 'vendors', 'products']) {
    assert.ok(!/@@unique/.test(modelOf(table)), `${table} has a @@unique`)
  }
})

// ── What the script prints (the deployment note's checks read these lines) ──
import { requiredNames, setupReport } from './selling-setup-plan.mjs'

test('the schema check names every column and table it looked for', () => {
  const names = requiredNames(REQUIRED_SCHEMA)
  assert.equal(names.length, REQUIRED_SCHEMA.length)
  assert.equal(names[0], 'orders.shop_id')
  assert.ok(names.includes('vendor_orders'))
  assert.ok(names.includes('vendor_credit_accounts.stop_noticed_at'))
})

test('the setup reports the three checks, the trigger and the accounts as present on a set-up database', () => {
  assert.deepEqual(setupReport(done), [
    'present: check vendor_credit_balance_nonneg',
    'present: check vendor_credit_held_nonneg',
    'present: check vendor_credit_covers_held',
    'present: trigger vendor_credit_entries_append_only',
    'present: a credit account for every seller',
  ])
})

test('the setup reports what is missing on a fresh database, and nothing before the push', () => {
  assert.deepEqual(setupReport(fresh), [
    'missing: check vendor_credit_balance_nonneg',
    'missing: check vendor_credit_held_nonneg',
    'missing: check vendor_credit_covers_held',
    'missing: trigger vendor_credit_entries_append_only',
    'missing: a credit account for 3 seller(s)',
  ])
  assert.deepEqual(setupReport({ ...fresh, tables: { accounts: false, entries: true } }), [])
})
