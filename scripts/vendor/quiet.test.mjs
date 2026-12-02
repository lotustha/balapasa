import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PARK_KEYS, PARKED_PREFIX, park, quietRefusal, restore } from './quiet.mjs'

function fakeDb() {
  const calls = []
  return { calls, query: async (sql, params = []) => { calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params }); return { rows: [], rowCount: 0 } } }
}

test('parking renames the keys that send a message, and only those', async () => {
  const db = fakeDb()
  await park(db)
  assert.equal(db.calls.length, 1)
  assert.match(db.calls[0].sql, /^UPDATE app_settings SET key = 'isocheck-parked:' \|\| key WHERE key = ANY\(\$1::text\[\]\)$/)
  assert.deepEqual(db.calls[0].params, [PARK_KEYS])
  const own = fakeDb()
  await park(own, ['WHATSAPP_ACCESS_TOKEN'])
  assert.deepEqual(own.calls[0].params, [['WHATSAPP_ACCESS_TOKEN']])
})

test('restoring renames a parked key back only where nothing took its place', async () => {
  const db = fakeDb()
  await restore(db)
  assert.equal(db.calls.length, 1)
  assert.match(db.calls[0].sql, new RegExp(`WHERE key LIKE '${PARKED_PREFIX}%'`))
  assert.match(db.calls[0].sql, /NOT IN \(SELECT key FROM app_settings\)/)
})

test('with its own list of keys, only those keys must be set aside', () => {
  const settingKeys = ['ORDER_NOTIFICATION_EMAIL', 'LOW_STOCK_NOTIFICATION_EMAIL', `${PARKED_PREFIX}WHATSAPP_ACCESS_TOKEN`]
  assert.equal(quietRefusal({ env: {}, settingKeys, keys: ['WHATSAPP_ACCESS_TOKEN'] }), null)
  assert.match(quietRefusal({ env: {}, settingKeys }), /ORDER_NOTIFICATION_EMAIL/)
  assert.match(quietRefusal({ env: {}, settingKeys: ['WHATSAPP_ACCESS_TOKEN'], keys: ['WHATSAPP_ACCESS_TOKEN'] }), /WHATSAPP_ACCESS_TOKEN/)
})

test('importing it connects to nothing; only the command checks the machine', () => {
  const src = readFileSync(new URL('./quiet.mjs', import.meta.url), 'utf8')
  const top = src.slice(0, src.indexOf('if (runAsCommand'))
  assert.doesNotMatch(top, /assertLocalOnly\(|new pg\.Client|config\(/)
  assert.match(src, /assertLocalOnly\('quiet'\)/)
})

test('the isolation check parks through it', () => {
  const src = readFileSync(new URL('./isolation-check.mjs', import.meta.url), 'utf8')
  assert.match(src, /from '\.\/quiet\.mjs'/)
  assert.doesNotMatch(src, /SET key = '\$\{PARKED_PREFIX\}' \|\| key/)
})
