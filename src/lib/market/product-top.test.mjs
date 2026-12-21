import test from 'node:test'
import assert from 'node:assert/strict'
import { featureTags, mediaCounter, savedAmount } from './product-top.ts'

test('feature tags: up to three of the product\'s own tags, short ones only', () => {
  assert.deepEqual(featureTags([]), [])
  assert.deepEqual(featureTags(undefined), [])
  assert.deepEqual(featureTags(['tee', 'cotton']), ['tee', 'cotton'])
  assert.deepEqual(featureTags(['a', 'b', 'c', 'd']), ['a', 'b', 'c'])
  // Internal tags (the import marker) never show, blanks and repeats are dropped.
  assert.deepEqual(featureTags(['_daraz', '  ', 'Waterproof', 'waterproof', ' No drilling ']), ['Waterproof', 'No drilling'])
  // A long tag is a sentence, not a feature: left out rather than cut.
  assert.deepEqual(featureTags(['x'.repeat(29), 'ok']), ['ok'])
  assert.deepEqual(featureTags(['x'.repeat(28)]), ['x'.repeat(28)])
})

test('the media counter shows only when there is more than one picture or video', () => {
  assert.equal(mediaCounter(1, 1), null)
  assert.equal(mediaCounter(1, 0), null)
  assert.equal(mediaCounter(1, 3), '1 / 3')
  assert.equal(mediaCounter(4, 4), '4 / 4')
})

test('the saving is the regular price less the price paid, never below nothing', () => {
  assert.equal(savedAmount(180, 108), 72)
  assert.equal(savedAmount(100, 100), 0)
  assert.equal(savedAmount(100, 120), 0)
  assert.equal(savedAmount(99.5, 90), 9.5)
})
