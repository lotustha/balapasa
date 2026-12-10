import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  lineKey, cartCounts, checkoutSections, summaryLabel, cartArrangement,
  MARKET_PACKAGES_BUILT, NO_SELLER_CHECKOUT_YET,
} from './cart.ts'

// ── Lines ────────────────────────────────────────────────────────────────────

test('a variant line has its own key', () => {
  assert.equal(lineKey({ id: 'p1' }), 'p1')
  assert.equal(lineKey({ id: 'p1', variantId: null }), 'p1')
  assert.equal(lineKey({ id: 'p1', variantId: 'v2' }), 'p1:v2')
  assert.notEqual(lineKey({ id: 'p1', variantId: 'v2' }), lineKey({ id: 'p1', variantId: 'v3' }))
})

test('a line from a store offer has its own key; a line without keeps the key it always had', () => {
  assert.equal(lineKey({ id: 'p1', offerId: null }), 'p1')
  assert.equal(lineKey({ id: 'p1', offerId: 'o1' }), 'p1@o1')
  assert.equal(lineKey({ id: 'p1', variantId: 'v2', offerId: 'o1' }), 'p1:v2@o1')
  assert.notEqual(lineKey({ id: 'p1', offerId: 'o1' }), lineKey({ id: 'p1' }))
})

test('the key is the one CartContext uses', () => {
  const src = readFileSync(new URL('../../context/CartContext.tsx', import.meta.url), 'utf8')
  assert.match(src, /const base = i\.variantId \? `\$\{i\.id\}:\$\{i\.variantId\}` : i\.id\r?\n  return i\.offerId \? `\$\{base\}@\$\{i\.offerId\}` : base/)
})

test('units count quantities and lines count rows', () => {
  assert.deepEqual(cartCounts([]), { lines: 0, units: 0 })
  assert.deepEqual(cartCounts([{ quantity: 2 }, { quantity: 1 }, { quantity: 3 }]), { lines: 3, units: 6 })
})

test('the summary label names the units and the total', () => {
  assert.equal(summaryLabel(1, 'NPR 2,300'), 'Order summary, 1 item, NPR 2,300')
  assert.equal(summaryLabel(5, 'NPR 5,989'), 'Order summary, 5 items, NPR 5,989')
})

// ── Checkout sections ────────────────────────────────────────────────────────

const ids = list => list.map(s => `${s.n} ${s.id}`)

test('checkout sections keep their numbers when saved addresses are absent', () => {
  // The list depends only on what is known when the page opens; a section drawn later (a new
  // address, the delivery options once the address is complete) has had its number all along.
  assert.deepEqual(ids(checkoutSections({ savedAddresses: true, guest: false })),
    ['1 saved', '2 recipient', '3 address', '4 note', '5 delivery', '6 payment'])
  assert.deepEqual(ids(checkoutSections({ savedAddresses: false, guest: false })),
    ['1 recipient', '2 address', '3 note', '4 delivery', '5 payment'])
  // The same inputs always give the same numbers.
  assert.deepEqual(checkoutSections({ savedAddresses: false, guest: false }), checkoutSections({ savedAddresses: false, guest: false }))
})

test('a guest has the save-my-details section and a signed-in shopper does not', () => {
  const guest = checkoutSections({ savedAddresses: false, guest: true })
  assert.deepEqual(ids(guest), ['1 recipient', '2 address', '3 note', '4 delivery', '5 payment', '6 save'])
  assert.equal(checkoutSections({ savedAddresses: false, guest: false }).some(s => s.id === 'save'), false)
  // A guest has no saved addresses, whatever is passed.
  assert.equal(checkoutSections({ savedAddresses: true, guest: true }).some(s => s.id === 'saved'), false)
})

test('every section has a title', () => {
  for (const s of checkoutSections({ savedAddresses: true, guest: false })) assert.ok(s.title.length > 0)
  for (const s of checkoutSections({ savedAddresses: false, guest: true })) assert.ok(s.title.length > 0)
})

// ── The arrangement (Review Focus 14) ────────────────────────────────────────

test('the Classic shell is always the Classic cart', () => {
  for (const hasSellerItems of [false, true]) for (const packagesBuilt of [false, true]) {
    assert.equal(cartArrangement({ shell: 'classic', hasSellerItems, packagesBuilt }), 'classic')
  }
})

test('Marketplace with no seller item is the flat Marketplace cart', () => {
  assert.equal(cartArrangement({ shell: 'marketplace', hasSellerItems: false, packagesBuilt: false }), 'market-flat')
  assert.equal(cartArrangement({ shell: 'marketplace', hasSellerItems: false, packagesBuilt: true }), 'market-flat')
})

test('Marketplace with a seller item is the Classic body until the packages are built', () => {
  assert.equal(cartArrangement({ shell: 'marketplace', hasSellerItems: true, packagesBuilt: false }), 'classic')
})

test('and the Marketplace packages once they are', () => {
  assert.equal(cartArrangement({ shell: 'marketplace', hasSellerItems: true, packagesBuilt: true }), 'market-packages')
})

test('anything that is not the Marketplace shell is Classic', () => {
  assert.equal(cartArrangement({ shell: /** @type {any} */ ('toString'), hasSellerItems: false, packagesBuilt: false }), 'classic')
})

test('Phase A ships with the packages not built and no seller line possible', () => {
  assert.equal(MARKET_PACKAGES_BUILT, false)
  assert.equal(NO_SELLER_CHECKOUT_YET, false)
})

// ── Who decides ──────────────────────────────────────────────────────────────

const root = new URL('../../../', import.meta.url)
const read = rel => readFileSync(new URL(rel, root), 'utf8').replace(/\r\n/g, '\n')
const count = (src, re) => (src.match(re) ?? []).length

test('the cart page and the checkout both choose with cartArrangement and with nothing else', () => {
  for (const rel of ['src/app/(shop)/cart/page.tsx', 'src/app/(shop)/checkout/CheckoutClient.tsx']) {
    const src = read(rel)
    assert.equal(count(src, /cartArrangement\(/g), 1, `${rel} calls cartArrangement once`)
    // Piece 4 is on the branch (its Task 15; the look's Task 26A, Step 4): the rule takes its
    // hasSellerItems(groups), worked out from the server's answer, not the named constant.
    assert.match(src, /hasSellerItems: sellerCart/, `${rel} passes piece 4's answer`)
    assert.match(src, /const sellerCart = hasSellerItems\(groups\)/, `${rel} asks piece 4's hasSellerItems`)
    assert.match(src, /packagesBuilt: MARKET_PACKAGES_BUILT/, `${rel} passes MARKET_PACKAGES_BUILT`)
    // No other look at the shell: the only mention is the one handed to cartArrangement.
    assert.equal(count(src, /'marketplace'|"marketplace"/g), 0, `${rel} compares no shell itself`)
    assert.equal(count(src, /\.shell\b/g), 1, `${rel} reads the shell once, for cartArrangement`)
  }
})
