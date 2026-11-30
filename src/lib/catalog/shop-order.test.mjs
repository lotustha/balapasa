import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { shopListOrder } from './shop-order.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

const day = n => new Date(Date.UTC(2026, 10, n))
const shop = (id, over = {}) => ({ id, featured: false, tier: 'NEW', createdAt: day(1), ...over })

test('featured first, then the higher tier, then more counted followers, then the older shop, then id', () => {
  const rows = [
    shop('new-old', { createdAt: day(1) }),
    shop('new-liked', { createdAt: day(5) }),
    shop('top', { tier: 'TOP' }),
    shop('rising', { tier: 'RISING' }),
    shop('trusted', { tier: 'TRUSTED' }),
    shop('featured-new', { featured: true }),
    shop('new-b', { createdAt: day(3) }),
    shop('new-a', { createdAt: day(3) }),
  ]
  assert.deepEqual(shopListOrder(rows, { 'new-liked': 2 }), [
    'featured-new', 'top', 'trusted', 'rising', 'new-liked', 'new-old', 'new-a', 'new-b',
  ])
})

test('without featured first the tier leads', () => {
  const rows = [shop('featured-new', { featured: true }), shop('top', { tier: 'TOP' })]
  assert.deepEqual(shopListOrder(rows, {}, { featuredFirst: false }), ['top', 'featured-new'])
})

test('thirty follows from accounts that are not counted move a shop nowhere', () => {
  // The counts handed in are of counted followers only: the scripted accounts are not among them.
  const rows = [shop('honest', { createdAt: day(1) }), shop('scripted', { createdAt: day(2) })]
  assert.deepEqual(shopListOrder(rows, { honest: 0, scripted: 0 }), ['honest', 'scripted'])
  assert.deepEqual(shopListOrder(rows, { honest: 1 }), ['honest', 'scripted'])
})

test('a public follower count is of customers with a verified email or a delivered order', () => {
  const text = src('src/lib/catalog/shops.ts')
  // No count of bare follow rows is left: anyone can register an account and follow.
  assert.doesNotMatch(text, /shopFollow\.(count|groupBy)\(/)
  assert.doesNotMatch(text, /follows: \{ _count/)
  assert.match(text, /email_verified_at IS NOT NULL/)
  assert.match(text, /o\.status = 'DELIVERED'/)
  assert.match(text, /shopListOrder\(/)
})

test('the tier is read to order the list and never leaves the file', () => {
  const text = src('src/lib/catalog/shops.ts')
  const select = /export const PUBLIC_SHOP_PAGE_SELECT = \{([^}]*)\}/.exec(text)?.[1] ?? ''
  assert.equal(select.includes('tier'), false)
  // The rows that are returned are read with the public select and nothing else.
  assert.equal([...text.matchAll(/select: PUBLIC_SHOP_PAGE_SELECT/g)].length, 2)
  assert.equal([...text.matchAll(/tier: true/g)].length, 1)
})
