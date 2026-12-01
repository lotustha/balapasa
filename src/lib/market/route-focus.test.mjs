import test from 'node:test'
import assert from 'node:assert/strict'
import { focusMainAfter } from './route-focus.ts'

test('the first render of a page never moves focus', () => {
  assert.equal(focusMainAfter(null, '/', false), false)
  assert.equal(focusMainAfter(null, '/products', false), false)
})

test('a client navigation to another page moves focus to main', () => {
  assert.equal(focusMainAfter('/', '/products', false), true)
  assert.equal(focusMainAfter('/products', '/products/seed-part', false), true)
  assert.equal(focusMainAfter('/account/orders', '/account/wishlist', false), true)
})

test('the same page again (a filter or sort, which changes only the query) leaves focus where it is', () => {
  assert.equal(focusMainAfter('/products', '/products', false), false)
})

test('focus inside an open dialog stays there', () => {
  assert.equal(focusMainAfter('/', '/products', true), false)
})
