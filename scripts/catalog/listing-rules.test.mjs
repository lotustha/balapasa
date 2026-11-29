import test from 'node:test'
import assert from 'node:assert/strict'
import { FOLLOW_LIFT } from './rank.mjs'
import { usesRanking, toRanked, orderMatches, rankRow, pageOfRow, spreadShops } from './listing-rules.mjs'

const row = (id, over = {}) => ({
  id, shopId: 'house', stock: 5, trackInventory: true, score: 50, createdAt: '2026-01-01T00:00:00Z', ...over,
})

// ── When the ranking is asked for ────────────────────────────────────────────

test('the ranking is used only with the marketplace on and no sort or sort=best', () => {
  assert.equal(usesRanking({ marketplace: true, sort: null }), true)
  assert.equal(usesRanking({ marketplace: true, sort: undefined }), true)
  assert.equal(usesRanking({ marketplace: true, sort: '' }), true)
  assert.equal(usesRanking({ marketplace: true, sort: 'best' }), true)
})

test('with the marketplace off nothing is ranked, whatever the sort says', () => {
  for (const sort of [null, undefined, '', 'best', 'newest']) {
    assert.equal(usesRanking({ marketplace: false, sort }), false)
  }
})

test('newest and every other existing sort keep their own order with the marketplace on', () => {
  for (const sort of ['newest', 'price-asc', 'price-desc', 'rating', 'popular', 'stock-asc', 'name-asc', 'anything']) {
    assert.equal(usesRanking({ marketplace: true, sort }), false)
  }
})

// ── Rows from either driver ──────────────────────────────────────────────────

test('a database row becomes a ranked item whether numbers arrive as numbers, strings or BigInt', () => {
  const want = { id: 'a', shopId: 's1', stock: 3, trackInventory: true, score: 54.5, createdAt: '2026-01-02T00:00:00Z' }
  assert.deepEqual(toRanked({ id: 'a', shop_id: 's1', stock: 3, track_inventory: true, rank_score: 54.5, created_at: '2026-01-02T00:00:00Z' }), want)
  assert.deepEqual(toRanked({ id: 'a', shop_id: 's1', stock: '3', track_inventory: true, rank_score: '54.5', created_at: '2026-01-02T00:00:00Z' }), want)
  assert.deepEqual(toRanked({ id: 'a', shop_id: 's1', stock: 3n, track_inventory: true, rank_score: 54.5, created_at: '2026-01-02T00:00:00Z' }), want)
})

test('a row with no score counts as 0 and a row with no shop keeps no shop', () => {
  const r = toRanked({ id: 'a', shop_id: null, stock: 1, track_inventory: false, rank_score: null, created_at: '2026-01-02T00:00:00Z' })
  assert.equal(r.score, 0)
  assert.equal(r.shopId, null)
  assert.equal(r.trackInventory, false)
})

// ── Search order ─────────────────────────────────────────────────────────────

test('in search every in-stock match is above every sold-out one', () => {
  const rows = [row('out', { stock: 0, score: 130 }), row('in', { score: 0 })]
  const matches = [{ id: 'out', tier: 4, closeness: 1 }, { id: 'in', tier: 1, closeness: 0 }]
  assert.deepEqual(orderMatches(rows, matches).map(r => r.id), ['in', 'out'])
})

test('in search the match tier decides before the score', () => {
  const rows = [row('high', { score: 120 }), row('exact', { score: 10 })]
  const matches = [{ id: 'high', tier: 3, closeness: 0.9 }, { id: 'exact', tier: 4, closeness: 0.5 }]
  assert.deepEqual(orderMatches(rows, matches).map(r => r.id), ['exact', 'high'])
})

test('in one tier the score decides, then the closeness of the spelling', () => {
  const rows = [row('a', { score: 40 }), row('b', { score: 60 }), row('c', { score: 60 })]
  const matches = [
    { id: 'a', tier: 3, closeness: 0.9 }, { id: 'b', tier: 3, closeness: 0.2 }, { id: 'c', tier: 3, closeness: 0.7 },
  ]
  assert.deepEqual(orderMatches(rows, matches).map(r => r.id), ['c', 'b', 'a'])
})

test('a followed shop gains the follower lift in search, and only that shop', () => {
  const rows = [row('plain', { shopId: 's1', score: 50 }), row('followed', { shopId: 's2', score: 50 - FOLLOW_LIFT + 1 })]
  const matches = [{ id: 'plain', tier: 3, closeness: 0.5 }, { id: 'followed', tier: 3, closeness: 0.5 }]
  assert.deepEqual(orderMatches(rows, matches).map(r => r.id), ['plain', 'followed'])
  assert.deepEqual(orderMatches(rows, matches, ['s2']).map(r => r.id), ['followed', 'plain'])
  assert.deepEqual(orderMatches(rows, matches, ['s3']).map(r => r.id), ['plain', 'followed'])
})

test('the follower lift does not beat a better match or put a sold-out product first', () => {
  const rows = [row('exact', { shopId: 's1', score: 50 }), row('followed', { shopId: 's2', score: 50 })]
  const matches = [{ id: 'exact', tier: 4, closeness: 1 }, { id: 'followed', tier: 3, closeness: 1 }]
  assert.deepEqual(orderMatches(rows, matches, ['s2']).map(r => r.id), ['exact', 'followed'])
  const soldOut = [row('in', { shopId: 's1', score: 0 }), row('gone', { shopId: 's2', stock: 0, score: 0 })]
  const same = [{ id: 'in', tier: 3, closeness: 1 }, { id: 'gone', tier: 3, closeness: 1 }]
  assert.deepEqual(orderMatches(soldOut, same, ['s2']).map(r => r.id), ['in', 'gone'])
})

test('a row that is not among the matches is left out, and a match with no row is ignored', () => {
  const rows = [row('a'), row('stray')]
  const matches = [{ id: 'a', tier: 2, closeness: 0.5 }, { id: 'filtered-away', tier: 4, closeness: 1 }]
  assert.deepEqual(orderMatches(rows, matches).map(r => r.id), ['a'])
})

test('equal search results always come out in the same order', () => {
  const rows = [row('b'), row('a'), row('c', { createdAt: '2026-02-01T00:00:00Z' })]
  const matches = rows.map(r => ({ id: r.id, tier: 2, closeness: 0.5 }))
  assert.deepEqual(orderMatches(rows, matches).map(r => r.id), ['c', 'a', 'b'])
  assert.deepEqual(orderMatches([...rows].reverse(), matches).map(r => r.id), ['c', 'a', 'b'])
})

// ── A home row ───────────────────────────────────────────────────────────────

test('a row is the ranked order: in stock first, then the score', () => {
  const rows = [row('low', { score: 10 }), row('gone', { stock: 0, score: 99 }), row('high', { score: 80 })]
  assert.deepEqual(rankRow(rows, { take: 8, houseShopId: 'house' }), ['high', 'low', 'gone'])
})

test('a row holds at most three products of one shop when there are others to show', () => {
  const rows = [
    ...[1, 2, 3, 4, 5, 6].map(n => row('h' + n, { score: 90 - n })),
    ...[1, 2, 3, 4, 5, 6].map(n => row('v' + n, { shopId: 'v', score: 50 - n })),
    ...[1, 2].map(n => row('w' + n, { shopId: 'w', score: 20 - n })),
  ]
  const ids = rankRow(rows, { take: 8, houseShopId: 'house' })
  assert.deepEqual(ids, ['h1', 'h2', 'h3', 'v1', 'v2', 'v3', 'w1', 'w2'])
})

test('a product with no shop counts as the house shop in a row', () => {
  const rows = [
    row('n1', { shopId: null, score: 90 }), row('n2', { shopId: null, score: 89 }),
    row('h1', { score: 88 }), row('h2', { score: 87 }),
    row('v1', { shopId: 'v', score: 10 }),
  ]
  assert.deepEqual(rankRow(rows, { take: 4, houseShopId: 'house' }), ['n1', 'n2', 'h1', 'v1'])
})

test('a row with one shop only is filled from that shop', () => {
  const rows = [1, 2, 3, 4, 5].map(n => row('h' + n, { score: 90 - n }))
  assert.deepEqual(rankRow(rows, { take: 4, houseShopId: 'house' }), ['h1', 'h2', 'h3', 'h4'])
})

// ── A list kept in its own order, shops spread ───────────────────────────────

test('spreading shops keeps the given order and moves nothing when the list is short enough', () => {
  const items = [{ id: 'a', shopId: 'x' }, { id: 'b', shopId: 'x' }, { id: 'c', shopId: 'x' }, { id: 'd', shopId: 'x' }]
  assert.deepEqual(spreadShops(items, { take: 10, houseShopId: null }).map(i => i.id), ['a', 'b', 'c', 'd'])
})

test('spreading shops takes three per shop into the first `take`, in the given order', () => {
  const items = [
    ...['a1', 'a2', 'a3', 'a4', 'a5'].map(id => ({ id, shopId: 'a' })),
    ...['b1', 'b2'].map(id => ({ id, shopId: 'b' })),
  ]
  assert.deepEqual(spreadShops(items, { take: 5, houseShopId: null }).map(i => i.id), ['a1', 'a2', 'a3', 'b1', 'b2'])
})

// ── Paging a spread list ─────────────────────────────────────────────────────

test('the first page of a spread list is the row, and the pages together hold every item once', () => {
  const items = [
    ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'].map(id => ({ id, shopId: 'a' })),
    ...['b1', 'b2', 'b3'].map(id => ({ id, shopId: 'b' })),
  ]
  const opts = { pageSize: 4, houseShopId: null }
  const pages = [1, 2, 3, 4].map(page => pageOfRow(items, { ...opts, page }).map(i => i.id))
  assert.deepEqual(pages[0], ['a1', 'a2', 'a3', 'b1'])
  assert.deepEqual(pages[1], ['a4', 'a5', 'a6', 'a7'])
  assert.deepEqual(pages[2], ['b2', 'b3'])
  assert.deepEqual(pages[3], [])
  const all = pages.flat()
  assert.equal(all.length, items.length)
  assert.equal(new Set(all).size, items.length)
})

test('a page number below one is the first page', () => {
  const items = [{ id: 'a', shopId: 'x' }, { id: 'b', shopId: 'y' }]
  assert.deepEqual(pageOfRow(items, { page: 0, pageSize: 1, houseShopId: null }).map(i => i.id), ['a'])
})
