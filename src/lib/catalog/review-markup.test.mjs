import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Reads source: two things of the marketplace face that live in markup only.

const root = fileURLToPath(new URL('../../../', import.meta.url))
const src = path => readFileSync(root + path, 'utf8').replace(/\r\n/g, '\n')

test("a shop's search form is not remounted when the address changes, so the keyboard focus stays in it", () => {
  const view = src('src/components/shop/ShopView.tsx')
  assert.doesNotMatch(view, /<ShopSearch\s+key=/)
  // The form follows the address from the inside instead.
  const form = src('src/components/shop/ShopSearch.tsx')
  assert.match(form, /if \(q !== seenQ\)/)
  assert.match(form, /if \(sort !== seenSort\)/)
})

test('a product that cannot be ordered shows no low-stock urgency and no delivery estimate', () => {
  const page = src('src/app/(shop)/products/[slug]/ProductDetailClient.tsx')
  assert.match(page, /!notTaking && variantStock > 0 && variantStock <= 20 \?/)
  const estimate = page.indexOf('Estimated delivery:')
  assert.ok(estimate > 0)
  const before = page.slice(0, estimate)
  const gate = before.lastIndexOf('{!notTaking && (')
  assert.ok(gate > 0 && estimate - gate < 600, 'the delivery estimate is not behind !notTaking')
  // notTaking is known before either block is drawn.
  assert.ok(page.indexOf('const notTaking =') < page.indexOf('Only {variantStock} left!'))
})
