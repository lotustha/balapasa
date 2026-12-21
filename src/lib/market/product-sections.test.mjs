import test from 'node:test'
import assert from 'node:assert/strict'
import {
  activeSection, barsCaption, hasDescription, moreReviewsLabel, reviewSummary, sectionTabs, keyDetails, starBreakdown, starChipLabel,
} from './product-sections.ts'

test('the tabs: no Specifications tab; Description only when there is something in it', () => {
  assert.deepEqual(sectionTabs({ description: true, reviews: 9, faq: false }).map(t => t.label),
    ['Description', 'Reviews (9)'])
  assert.deepEqual(sectionTabs({ description: false, reviews: 0, faq: false }).map(t => t.label),
    ['Reviews'])
  assert.deepEqual(sectionTabs({ description: true, reviews: 1, faq: true }).map(t => t.label),
    ['Description', 'Reviews (1)', 'Common questions'])
  // Each tab points at its section's id.
  assert.deepEqual(sectionTabs({ description: true, reviews: 2, faq: true }).map(t => t.id),
    ['mk-pd-desc', 'reviews', 'mk-pd-faq'])
})

test('keyDetails keeps only what the page shows nowhere else: brand, weight, dimensions', () => {
  const specs = [['Brand', 'Acme'], ['SKU', 'DZ-1'], ['Category', 'Tools'], ['Weight', '0.1 kg'],
    ['Dimensions', '5 × 5 × 3 cm'], ['Tags', 'a, b'], ['Color', 'Red, Blue'], ['Availability', '853 in stock'], ['Tax', 'Inclusive of VAT']]
  assert.deepEqual(keyDetails(specs), [['Brand', 'Acme'], ['Weight', '0.1 kg'], ['Dimensions', '5 × 5 × 3 cm']])
  assert.deepEqual(keyDetails([['SKU', 'x'], ['Availability', 'In stock']]), [])
  assert.deepEqual(keyDetails([]), [])
})

test('a description counts when it has words or a picture, not when it is empty markup', () => {
  assert.equal(hasDescription(''), false)
  assert.equal(hasDescription(null), false)
  assert.equal(hasDescription('<p> </p><br>'), false)
  assert.equal(hasDescription('<p>&nbsp;</p>'), false)
  assert.equal(hasDescription('<p>Strong hooks</p>'), true)
  assert.equal(hasDescription('<img src="a.jpg">'), true)
})

test('the review count and average: the stored ones, or the listed reviews when those are more', () => {
  assert.deepEqual(reviewSummary(4.8, 9, [5, 4]), { count: 9, average: 4.8 })
  // A product whose stored count lags the reviews on the page: the page's own reviews decide.
  assert.deepEqual(reviewSummary(0, 0, [5, 4, 4]), { count: 3, average: 4.3 })
  assert.deepEqual(reviewSummary(0, 0, []), { count: 0, average: 0 })
})

test('the star breakdown: a row per star from five down, nothing when there are no reviews', () => {
  assert.deepEqual(starBreakdown([]), [])
  assert.deepEqual(starBreakdown([5, 5, 5, 5, 5, 5, 5, 4, 4]), [
    { stars: 5, count: 7, pct: 78 },
    { stars: 4, count: 2, pct: 22 },
    { stars: 3, count: 0, pct: 0 },
    { stars: 2, count: 0, pct: 0 },
    { stars: 1, count: 0, pct: 0 },
  ])
})

test('the filter chips say "5 star", never a symbol', () => {
  assert.equal(starChipLabel(0), 'All')
  assert.equal(starChipLabel(5), '5 star')
  assert.equal(starChipLabel(1), '1 star')
})

test('"Show n more reviews" only when some are hidden', () => {
  assert.equal(moreReviewsLabel(9, 4), 'Show 5 more reviews')
  assert.equal(moreReviewsLabel(5, 4), 'Show 1 more review')
  assert.equal(moreReviewsLabel(4, 4), null)
  assert.equal(moreReviewsLabel(2, 4), null)
})

test('the active tab is the last section whose top has passed the line under the bar', () => {
  const tops = [{ id: 'a', top: 300 }, { id: 'b', top: 900 }, { id: 'c', top: 1600 }]
  assert.equal(activeSection(tops, 200), 'a')
  assert.equal(activeSection(tops, 300), 'a')
  assert.equal(activeSection(tops, 950), 'b')
  assert.equal(activeSection(tops, 5000), 'c')
  assert.equal(activeSection([], 100), null)
  // Two cards side by side start at the same height: the first of them is the one marked.
  const duo = [{ id: 'desc', top: 300 }, { id: 'spec', top: 300 }, { id: 'rev', top: 1600 }]
  assert.equal(activeSection(duo, 500), 'desc')
  assert.equal(activeSection(duo, 1700), 'rev')
  // Unless the second is the one already marked (its tab was clicked): a tie keeps it.
  assert.equal(activeSection(duo, 500, 'spec'), 'spec')
  assert.equal(activeSection([{ id: 'desc', top: 300 }, { id: 'spec', top: 302 }], 500, 'desc'), 'desc')
  // Not a tie: the marked one gives way.
  assert.equal(activeSection(duo, 1700, 'spec'), 'rev')
  assert.equal(activeSection(duo, 500, 'rev'), 'desc')
})

test('the line over the star bars says when they cover fewer reviews than the count', () => {
  assert.equal(barsCaption(9, 9), null)
  assert.equal(barsCaption(45, 30), 'From the latest 30 reviews')
  assert.equal(barsCaption(2, 1), 'From the latest 1 review')
  assert.equal(barsCaption(12, 0), 'The reviews behind this rating are not listed here.')
})
