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
  // Since the product page was split into blocks: the stock line is in the title panel, the
  // estimate is its own block, the Classic arrangement places it, and the hook knows notTaking.
  const title = src('src/components/product/PriceBlock.tsx')
  assert.match(title, /!notTaking && variantStock > 0 && variantStock <= 20 \?/)
  assert.ok(title.indexOf('Only {variantStock} left!') > title.indexOf('!notTaking && variantStock > 0'))
  assert.ok(src('src/components/product/DeliveryEstimate.tsx').includes('Estimated delivery:'))
  const page = src('src/app/(shop)/products/[slug]/ProductDetailClient.tsx')
  assert.match(page, /\{!notTaking && <DeliveryEstimate d=\{d\} \/>\}/)
  assert.equal([...page.matchAll(/<DeliveryEstimate\b/g)].length, 1, 'the delivery estimate is drawn once, behind !notTaking')
  // notTaking is known before either block is drawn.
  assert.match(src('src/components/product/useProductDetail.ts'), /const notTaking = notTakingReason\(/)
})
