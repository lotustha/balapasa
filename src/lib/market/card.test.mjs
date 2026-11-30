import test from 'node:test'
import assert from 'node:assert/strict'
import { cardBadge, shownPrice, canAdd, heldPrice } from './card.ts'

const END = '2026-12-01T18:00:00.000Z'

test('sold out wins over a discount and over new', () => {
  assert.deepEqual(cardBadge({ stock: 0, price: 1000, salePrice: 700, isNew: true }), { kind: 'out', text: 'Sold out' })
  assert.deepEqual(cardBadge({ stock: 0, trackInventory: true, price: 1000 }), { kind: 'out', text: 'Sold out' })
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, salePrice: 780, isNew: true }), { kind: 'off', text: '22% off' })
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, isNew: true }), { kind: 'new', text: 'New' })
  assert.equal(cardBadge({ stock: 3, price: 1000 }), null)
})

test('a product that is always available is never sold out', () => {
  assert.deepEqual(cardBadge({ stock: 0, trackInventory: false, price: 1000, isNew: true }), { kind: 'new', text: 'New' })
  assert.equal(cardBadge({ stock: -2, trackInventory: false, price: 1000 }), null)
  assert.equal(canAdd({ stock: 0, trackInventory: false }), true)
})

test('a discount under one percent shows no badge', () => {
  assert.equal(cardBadge({ stock: 3, price: 1000, salePrice: 994 }), null)
  assert.equal(cardBadge({ stock: 3, price: 1000, salePrice: 1000 }), null)
  assert.equal(cardBadge({ stock: 3, price: 1000, salePrice: 1200 }), null)
  assert.equal(cardBadge({ stock: 3, price: 1000, salePrice: null }), null)
  assert.equal(cardBadge({ stock: 3, price: 1000, salePrice: 995 }), null)
  // Rounded as the rest of the store rounds it (discountPercent): 21.7% is 22% off.
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, salePrice: 783 }), { kind: 'off', text: '22% off' })
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, salePrice: 990 }), { kind: 'off', text: '1% off' })
})

test('a rank replaces the badge', () => {
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, salePrice: 700, isNew: true }, 1), { kind: 'rank', text: '1' })
  assert.deepEqual(cardBadge({ stock: 0, price: 1000 }, 5), { kind: 'rank', text: '5' })
  // Only the real top five are ranks.
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, isNew: true }, 6), { kind: 'new', text: 'New' })
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, isNew: true }, 0), { kind: 'new', text: 'New' })
  assert.deepEqual(cardBadge({ stock: 3, price: 1000, isNew: true }, 2.5), { kind: 'new', text: 'New' })
})

test('before the timer ends the card shows the price it was given, whatever the clock says', () => {
  // The card is given a sale whose end is already past by any clock: the function never looks.
  const past = '2001-01-01T00:00:00.000Z'
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 780, saleEndsAt: past }, false), { price: 780, was: 1000, endsAt: Date.parse(past) })
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 780, saleEndsAt: END }, false), { price: 780, was: 1000, endsAt: Date.parse(END) })
})

test('once the timer has ended the card shows the regular price and no end', () => {
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 780, saleEndsAt: END }, true), { price: 1000, was: null, endsAt: null })
})

test('once the timer has ended the price line keeps the room of the old price, so the card does not shrink', () => {
  // Before the end the old price is shown, so nothing is held; after it, the room it took is.
  assert.equal(heldPrice({ price: 1000, salePrice: 780, saleEndsAt: END }, false), null)
  assert.equal(heldPrice({ price: 1000, salePrice: 780, saleEndsAt: END }, true), 1000)
  // No sale, or a sale with no timer, never had an end to reach.
  assert.equal(heldPrice({ price: 1000 }, true), null)
  assert.equal(heldPrice({ price: 1000, salePrice: 780 }, true), null)
})

test('a sale with no end time shows the sale price and no timer', () => {
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 780 }, false), { price: 780, was: 1000, endsAt: null })
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 780, saleEndsAt: null }, false), { price: 780, was: 1000, endsAt: null })
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 780, saleEndsAt: 'not a time' }, false), { price: 780, was: 1000, endsAt: null })
  // No sale at all, or a "sale" price that is not lower: the price alone.
  assert.deepEqual(shownPrice({ price: 1000 }, false), { price: 1000, was: null, endsAt: null })
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 1000, saleEndsAt: END }, false), { price: 1000, was: null, endsAt: null })
})

test('a product that cannot be ordered has no add button', () => {
  assert.equal(canAdd({ stock: 5 }), true)
  assert.equal(canAdd({ stock: 5, canOrder: false }), false)
  assert.equal(canAdd({ stock: 0 }), false)
  assert.equal(canAdd({ stock: 0, trackInventory: true }), false)
})
