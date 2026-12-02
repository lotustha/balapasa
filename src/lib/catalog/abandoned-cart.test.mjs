import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseCartItems, remindableLines } from '../abandoned-cart-lines.ts'

// The abandoned-cart reminder leaves out a product a shopper can no longer see, and nothing else.
// Behaviour, on the JSON the checkout really posts to /api/cart/abandon.

const root = fileURLToPath(new URL('../../../', import.meta.url))

// What CheckoutClient posted before it sent the product id: every cart stored until now looks like this.
const OLD_CART = JSON.stringify([
  { name: 'Phone stand', price: 450, quantity: 2, image: '/a.png' },
  { name: 'Cable', price: 120, quantity: 1, image: '/b.png' },
])

test('a stored cart without product ids still gets its reminder lines', () => {
  const lines = parseCartItems(OLD_CART)
  assert.deepEqual(lines.map(l => l.id), [null, null])
  // Nothing is blocked: the visible set is empty because there were no ids to look up.
  assert.deepEqual(remindableLines(lines, new Set()), [
    { name: 'Phone stand', quantity: 2, price: 450, image: '/a.png' },
    { name: 'Cable', quantity: 1, price: 120, image: '/b.png' },
  ])
})

test('a line whose product is no longer visible is left out, an unknown line is kept', () => {
  const lines = parseCartItems(JSON.stringify([
    { id: 'p-visible', name: 'Kept', price: 10, quantity: 1, image: '/k.png' },
    { id: 'p-blocked', name: 'Gone', price: 20, quantity: 1, image: '/g.png' },
    { name: 'No id', price: 30, quantity: 1 },
  ]))
  assert.deepEqual(remindableLines(lines, new Set(['p-visible'])).map(l => l.name), ['Kept', 'No id'])
  // Every known line hidden: nothing left to remind about.
  assert.deepEqual(remindableLines(parseCartItems(JSON.stringify([{ id: 'p-blocked', name: 'Gone', price: 1, quantity: 1 }])), new Set()), [])
})

test('broken cart JSON gives no lines', () => {
  assert.deepEqual(parseCartItems('not json'), [])
  assert.deepEqual(parseCartItems('{"a":1}'), [])
})

test('the checkout posts the product id of each line, and the reminder uses the pure filter', () => {
  const checkout = readFileSync(root + 'src/app/(shop)/checkout/CheckoutClient.tsx', 'utf8')
  const posts = [...checkout.matchAll(/fetch\('\/api\/cart\/abandon', \{\s*method: 'POST'[\s\S]*?\}\)\.catch/g)]
  assert.equal(posts.length, 1)
  assert.match(posts[0][0], /items\.map\(i => \(\{ id: i\.id, variantId: i\.variantId \?\? null, name: i\.name,/)
  const reminder = readFileSync(root + 'src/lib/abandoned-cart.ts', 'utf8')
  assert.match(reminder, /remindableLines\(lines\.get\(cart\.id\) \?\? \[\], visible\)/)
})
