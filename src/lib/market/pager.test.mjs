import test from 'node:test'
import assert from 'node:assert/strict'
import { pagerItems } from './pager.ts'

test('one page or none needs no pager', () => {
  assert.deepEqual(pagerItems(1, 1), [])
  assert.deepEqual(pagerItems(1, 0), [])
})

test('up to seven pages are all listed', () => {
  assert.deepEqual(pagerItems(1, 5), [1, 2, 3, 4, 5])
  assert.deepEqual(pagerItems(4, 7), [1, 2, 3, 4, 5, 6, 7])
})

test('many pages keep the first, the last and the neighbours of the current one, with gaps', () => {
  assert.deepEqual(pagerItems(1, 20), [1, 2, 3, 4, 5, 'gap', 20])
  assert.deepEqual(pagerItems(10, 20), [1, 'gap', 9, 10, 11, 'gap', 20])
  assert.deepEqual(pagerItems(20, 20), [1, 'gap', 16, 17, 18, 19, 20])
  // A gap never stands for a single page: that page is shown instead.
  assert.deepEqual(pagerItems(4, 20), [1, 2, 3, 4, 5, 'gap', 20])
  assert.deepEqual(pagerItems(17, 20), [1, 'gap', 16, 17, 18, 19, 20])
})

test('a page out of range is held to the range', () => {
  assert.deepEqual(pagerItems(0, 3), [1, 2, 3])
  assert.deepEqual(pagerItems(99, 20), pagerItems(20, 20))
  assert.deepEqual(pagerItems(Number.NaN, 3), [1, 2, 3])
})
