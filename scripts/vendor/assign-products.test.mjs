import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planAssignment, NO_PLATFORM_MESSAGE, HOUSE_TIER } from './assign-products-plan.mjs'

const OLDEST = new Date('2026-04-22T11:42:57Z')
const DONE = new Date('2026-11-30T06:00:00Z')

const fresh = (over = {}) => ({
  platformVendor: true,
  house: { id: 'house', backfilledAt: null },
  mirror: { id: 'mirror', backfilledAt: null },
  unowned: 330,
  missingItemIds: 320,
  missingSkuIds: 47,
  oldestProductAt: OLDEST,
  ...over,
})
const finished = (over = {}) => fresh({
  house: { id: 'house', backfilledAt: DONE },
  mirror: { id: 'mirror', backfilledAt: DONE },
  unowned: 0,
  missingItemIds: 0,
  missingSkuIds: 0,
  ...over,
})
const types = actions => actions.map(a => a.type)

test('without the platform vendor the only action is nothing, with the migrate message', () => {
  const expected = [{ type: 'nothing', reason: NO_PLATFORM_MESSAGE }]
  assert.deepEqual(planAssignment(fresh({ platformVendor: false, house: null, mirror: null })), expected)
  // A platform vendor whose trendwave shop is missing is the same resting state.
  assert.deepEqual(planAssignment(fresh({ house: null })), expected)
  // Shops named like the platform's but no platform vendor: still nothing.
  assert.deepEqual(planAssignment(fresh({ platformVendor: false })), expected)
  assert.match(NO_PLATFORM_MESSAGE, /^No platform vendor in this database: nothing assigned, the store stays in single-seller mode\. Run scripts\/vendor\/migrate-platform\.mjs first if this store should have shops\.$/)
})

test('a fresh database sets both shops once, assigns every product and fills the ids', () => {
  assert.deepEqual(planAssignment(fresh()), [
    { type: 'house-settings', publicSince: OLDEST },
    { type: 'mirror-settings' },
    { type: 'assign-products', count: 330 },
    { type: 'fill-daraz-ids', products: 320, variants: 47 },
  ])
})

test('a second run on a finished database plans nothing', () => {
  assert.deepEqual(planAssignment(finished()), [])
})

test('once a shop is backfilled its settings are left alone even if the admin changed them, and new shop-less products are still assigned', () => {
  // The planner is never told the settings, only when they were written: an admin's later change
  // to the tier or the limit cannot bring the settings action back.
  assert.deepEqual(planAssignment(finished({ unowned: 3 })), [{ type: 'assign-products', count: 3 }])
  assert.deepEqual(planAssignment(finished({ missingItemIds: 2 })), [{ type: 'fill-daraz-ids', products: 2, variants: 0 }])
  assert.deepEqual(planAssignment(finished({ missingSkuIds: 5 })), [{ type: 'fill-daraz-ids', products: 0, variants: 5 }])
})

test('the house shop is public since its oldest product\'s date', () => {
  assert.equal(planAssignment(fresh())[0].publicSince, OLDEST)
  // No product at all: null, which the script writes as now().
  assert.deepEqual(planAssignment(fresh({ unowned: 0, missingItemIds: 0, missingSkuIds: 0, oldestProductAt: null })), [
    { type: 'house-settings', publicSince: null },
    { type: 'mirror-settings' },
  ])
})

test('a house shop that lost its backfill time is set again', () => {
  const actions = planAssignment(finished({ house: { id: 'house', backfilledAt: null } }))
  assert.deepEqual(types(actions), ['house-settings'])
})

test('a database with no balapasa shop still backfills the house shop', () => {
  assert.deepEqual(types(planAssignment(fresh({ mirror: null }))), ['house-settings', 'assign-products', 'fill-daraz-ids'])
})

test('the house tier is one constant, Top', () => {
  assert.equal(HOUSE_TIER, 'TOP')
})

test('a product left with no shop after the commit is a warning, never a failed deploy', async () => {
  const { leftoverWarning } = await import('./assign-products-plan.mjs')
  assert.equal(leftoverWarning(0), null)
  assert.equal(
    leftoverWarning(1),
    'WARNING: 1 product was created with no shop while this ran. The storefront treats it as the house shop\'s; the next run gives it one.',
  )
  assert.match(leftoverWarning(3), /^WARNING: 3 products were created with no shop while this ran\./)

  const fs = await import('node:fs')
  const source = fs.readFileSync(new URL('./assign-products.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const afterCommit = source.slice(source.indexOf("await db.query('COMMIT')"), source.indexOf('try {\n  await main()'))
  assert.match(afterCommit, /leftoverWarning\(await report\(\)\)/)
  assert.equal(afterCommit.includes('process.exitCode'), false, 'the work is committed: the exit code stays 0')
})
