import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BUYER_DAILY_CAP, ordersToPromote, placedRecently, shopsToRelease } from './shop-state.ts'

// The day counter's three small rules that shop-day.ts applies: which order with no row yet
// may still be counted today, which of a buyer's uncounted orders take a freed place, and
// which shops an order no longer counts for. The last tests read source: the rules are wired.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

// 2026-11-30 10:00 in Nepal.
const now = new Date('2026-11-30T04:15:00Z')

test('an order placed today or yesterday in Nepal may be counted today', () => {
  assert.equal(placedRecently(new Date('2026-11-30T04:00:00Z'), now), true)
  // 23:30 Nepal time on the 29th: placed at night, confirmed the next morning.
  assert.equal(placedRecently(new Date('2026-11-29T17:45:00Z'), now), true)
  // 00:05 Nepal time on the 29th.
  assert.equal(placedRecently(new Date('2026-11-28T18:20:00Z'), now), true)
})

test('an older order with no row is not put on today: last week is not today', () => {
  // 23:55 Nepal time on the 28th.
  assert.equal(placedRecently(new Date('2026-11-28T18:10:00Z'), now), false)
  assert.equal(placedRecently(new Date('2026-11-23T06:00:00Z'), now), false)
})

test('the day that decides is the Nepal day, not the UTC day', () => {
  // 00:10 Nepal time on the 30th is still the 29th in UTC.
  const justAfterMidnight = new Date('2026-11-29T18:25:00Z')
  // 23:50 Nepal time on the 28th: two Nepal days back, one UTC day back.
  assert.equal(placedRecently(new Date('2026-11-28T18:05:00Z'), justAfterMidnight), false)
  assert.equal(placedRecently(new Date('2026-11-28T18:20:00Z'), justAfterMidnight), true)
})

const row = (orderId, counted) => ({ orderId, counted })

test('the cap is two', () => {
  assert.equal(BUYER_DAILY_CAP, 2)
})

test('a cancelled counted order hands its place to the buyer\'s oldest uncounted one', () => {
  // Three real orders, the first cancelled: its row is gone, the third takes the place.
  assert.deepEqual(ordersToPromote([row('b', true), row('c', false)]), ['c'])
  assert.deepEqual(ordersToPromote([row('b', true), row('c', false), row('d', false)]), ['c'])
  assert.deepEqual(ordersToPromote([row('c', false), row('d', false), row('e', false)]), ['c', 'd'])
})

test('nothing is promoted while the buyer still holds two counted orders, or has none waiting', () => {
  assert.deepEqual(ordersToPromote([row('a', true), row('b', true), row('c', false)]), [])
  assert.deepEqual(ordersToPromote([row('a', true)]), [])
  assert.deepEqual(ordersToPromote([]), [])
})

test('an order stops counting for the shops it no longer holds anything of', () => {
  assert.deepEqual(shopsToRelease(['a'], ['b']), ['a'])
  assert.deepEqual(shopsToRelease(['a', 'b'], ['b']), ['a'])
  assert.deepEqual(shopsToRelease(['a', 'b'], ['a', 'b']), [])
  assert.deepEqual(shopsToRelease([], ['a']), [])
  assert.deepEqual(shopsToRelease(['a'], []), ['a'])
})

test('settling an order applies the three rules', () => {
  const text = src('src/lib/catalog/shop-day.ts')
  const settle = text.slice(text.indexOf('export async function settleOrderCount'))
  assert.match(settle, /createdAt: true/)
  assert.match(settle, /placedRecently\(order\.createdAt, at\)/)
  assert.match(settle, /shopsToRelease\(/)
  const release = text.slice(text.indexOf('export async function releaseShopOrder'), text.indexOf('export async function settleOrderCount'))
  assert.match(release, /RETURNING buyer_key, counted/)
  assert.match(release, /ordersToPromote\(/)
})

test('changing an order\'s items settles its day counts, whatever the action', () => {
  const text = src('src/app/api/admin/orders/[id]/items/route.ts')
  assert.match(text, /import \{ settleOrderCount \} from '@\/lib\/catalog\/shop-day'/)
  // remove, update and add all run in one transaction that ends with the totals; the one settle
  // comes after that transaction, so every action is settled once it has committed.
  assert.equal([...text.matchAll(/return recalcTotals\(tx, id\)/g)].length, 1)
  assert.equal([...text.matchAll(/await settleOrderCount\(id\)/g)].length, 1)
  const tx = text.indexOf('await prisma.$transaction(async tx =>')
  const settle = text.indexOf('await settleOrderCount(id)')
  assert.ok(tx > 0 && settle > text.indexOf('return recalcTotals(tx, id)') && settle > tx)
  for (const a of ["action === 'remove'", "action === 'update'"]) assert.ok(text.indexOf(a, tx) > tx, a)
})
