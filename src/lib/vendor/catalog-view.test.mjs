import test from 'node:test'
import assert from 'node:assert/strict'
import { NOT_COPIED_BLOCKED as JOB_BLOCKED, NOT_COPIED_LOOKALIKE as JOB_LOOKALIKE, withoutBlocked } from '../../../scripts/daraz/catalog-rules.mjs'
import { NOT_COPIED_BLOCKED, NOT_COPIED_LOOKALIKE } from '../catalog/blacklist.ts'
import {
  HELD_BACK, HOUSE_PRICES, NOT_COPIED_TO_SITE, NOT_OPEN_YET, PAUSE_PLATFORM, PAUSE_VENDOR, PRODUCT_STATES, RULE_APPLIES, RULE_WAITS,
  NOT_COPIED_REASONS, blockedLine, copyStatus, listedLine, notCopied, pauseSentence, priceRuleMode, ruleSavedNote, figuresAgeNote, shownPrice, stockText, tierLine, websiteOrdersLine,
  SOLD_OUT_HERE, sellingClosedLine,
} from './catalog-view.ts'

// Invented fixtures only.
const shop = (more = {}) => ({
  catalogSync: true, catalogStatus: 'OK', catalogNote: '', catalogSyncedAt: '2026-11-30T01:07:00Z', catalogStale: false,
  products: 214, listed: false, tier: 'NEW', dailyOrderLimit: 10, websiteOrdersToday: 0, pricePercent: -5, rule: { mode: 'PERCENT', value: -5 }, isHouse: false,
  abilities: { priceRule: true }, ...more,
})

test('the price rule is a form for an owner, text for everyone else, and never offered for the house shop or a shop that is not copied', () => {
  assert.equal(priceRuleMode(shop()), 'form')
  assert.equal(priceRuleMode(shop({ abilities: { priceRule: false } })), 'text')
  assert.equal(priceRuleMode(shop({ isHouse: true, abilities: { priceRule: false } })), 'house')
  // Bala Pasa: the platform owner holds the ability, but nothing is copied, so there is nothing to rule.
  assert.equal(priceRuleMode(shop({ catalogSync: false, abilities: { priceRule: true } }), true), 'not-copied')
  assert.equal(priceRuleMode(shop({ catalogSync: false, isHouse: true }), true), 'house')
  // A seller's shop shows its rule before its first copy too: a new shop starts on the platform's rule.
  assert.equal(priceRuleMode(shop({ catalogSync: false, abilities: { priceRule: true } })), 'form')
  assert.equal(priceRuleMode(shop({ catalogSync: false, abilities: { priceRule: false } }), false), 'text')
  // No other shop of the platform vendor takes a seller's rule, copied or not, whatever ability it is sent with.
  assert.equal(priceRuleMode(shop(), true), 'not-copied')
  assert.equal(priceRuleMode(shop({ abilities: { priceRule: false } }), true), 'not-copied')
  assert.equal(HOUSE_PRICES, 'Website prices for this shop are managed in Settings, Daraz.')
  assert.equal(NOT_COPIED_TO_SITE, "This shop's Daraz catalog is not copied to the website.")
  assert.ok(RULE_APPLIES.includes('as soon as you save') && RULE_APPLIES.includes('every morning'))
  assert.ok(RULE_WAITS.includes('first time your Daraz catalog is copied'))
})

test('saving the rule says what happened to the prices', () => {
  assert.equal(ruleSavedNote({ total: 37, changes: 12 }), 'Saved. 12 of 37 products changed price.')
  assert.equal(ruleSavedNote({ total: 1, changes: 1 }), 'Saved. 1 of 1 product changed price.')
  assert.equal(ruleSavedNote({ total: 37, changes: 0 }), 'Saved. No price had to change.')
  // Before the first copy that stores Daraz's prices there is nothing to reprice yet.
  for (const none of [{ total: 0, changes: 0 }, null, undefined]) {
    assert.equal(ruleSavedNote(none), 'Saved. Prices change the next time your catalog is copied from Daraz (every morning).')
  }
})

test('a good copy says when, and how many products the shop has now', () => {
  const s = copyStatus(shop(), false)
  assert.equal(s.tone, 'ok')
  assert.equal(s.label, 'OK')
  assert.equal(s.at, '2026-11-30T01:07:00Z')
  assert.equal(s.message, null)
  assert.equal(s.held, null)
  assert.equal(s.products, '214 products')
  assert.equal(copyStatus(shop({ products: 1 }), false).products, '1 product')
})

test('a failed copy shows its message and keeps the time of the last good copy', () => {
  const s = copyStatus(shop({ catalogStatus: 'FAILED', catalogNote: 'Daraz returned 0 products while the shop has 214' }), false)
  assert.equal(s.tone, 'bad')
  assert.equal(s.label, 'Failed')
  assert.equal(s.message, 'Daraz returned 0 products while the shop has 214')
  assert.equal(s.at, '2026-11-30T01:07:00Z')
  // The operator's command line that the job appends to a refused run is not the seller's to read.
  const refused = copyStatus(shop({ catalogStatus: 'FAILED', catalogNote: 'Daraz returned 3 products while the shop has 12. If the shop really shrank, run once: node scripts/daraz/catalog-sync.mjs --shop seed-x --accept-shrink' }), false)
  assert.equal(refused.message, 'Daraz returned 3 products while the shop has 12.')
  // A failure with no message still says something.
  assert.equal(copyStatus(shop({ catalogStatus: 'FAILED', catalogNote: '' }), false).message, 'The copy did not finish.')
})

test('a seller is told about held-back listings only after a copy has gone stale, never the platform', () => {
  const stale = shop({ catalogStale: true, catalogSyncedAt: '2026-11-20T01:07:00Z' })
  assert.equal(copyStatus(stale, false).held, HELD_BACK)
  assert.equal(HELD_BACK, 'Your listings are held back from the store\'s search and home page until the next successful copy.')
  assert.equal(copyStatus(stale, true).held, null)
  assert.equal(copyStatus(shop({ catalogStale: false }), false).held, null)
})

test('a shop that was never copied says so instead of "held back"', () => {
  const s = copyStatus(shop({ catalogStatus: null, catalogSyncedAt: null, catalogStale: true, products: 0 }), false)
  assert.equal(s.tone, 'muted')
  assert.equal(s.label, 'Not copied yet')
  assert.equal(s.at, null)
  assert.equal(s.held, null)
  assert.equal(s.hint, 'Your catalog is copied every morning. Products appear here after the first copy.')
  // Products that were here before copies were recorded (the house shop): nothing is promised to "appear".
  const had = copyStatus(shop({ catalogStatus: null, catalogSyncedAt: null, products: 330 }), true)
  assert.equal(had.label, 'Not copied yet')
  assert.equal(had.hint, 'No copy has been recorded for this shop yet. Your catalog is copied every morning.')
  assert.equal(copyStatus(shop(), false).hint, null)
  // Never copied and the first try failed: the failure is what is shown.
  const failed = copyStatus(shop({ catalogStatus: 'FAILED', catalogNote: 'Reconnect Daraz', catalogSyncedAt: null, catalogStale: true }), false)
  assert.equal(failed.label, 'Failed')
  assert.equal(failed.at, null)
  assert.equal(failed.held, null)
})

test('a shop whose catalog is not copied has no copy status', () => {
  assert.equal(copyStatus(shop({ catalogSync: false }), true), null)
})

test('listed, tier and website orders are said in the plan\'s words', () => {
  assert.equal(listedLine(shop({ listed: false })), 'No. The platform lists your shop.')
  assert.equal(listedLine(shop({ listed: true })), 'Yes. The platform lists your shop.')
  assert.equal(tierLine(shop()), 'New seller, up to 10 website orders a day')
  assert.equal(tierLine(shop({ tier: 'RISING', dailyOrderLimit: 1 })), 'Rising seller, up to 1 website order a day')
  assert.equal(tierLine(shop({ tier: 'TOP', dailyOrderLimit: null })), 'Top seller, no daily limit on website orders')
  assert.equal(tierLine(shop({ tier: 'SOMETHING', dailyOrderLimit: null })), 'No daily limit on website orders')
  assert.equal(websiteOrdersLine(shop(), false), NOT_OPEN_YET)
  assert.equal(NOT_OPEN_YET, 'selling on the website has not opened yet.')
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3, dailyOrderLimit: null }), true), '3 today')
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3, dailyOrderLimit: 10 }), true), '3 of 10 today')
})

test('NOT COPIED lines of the catalog note are counted by reason', () => {
  const note = [
    'Daraz catalog seed-gadget-house 2026-11-30 01:07 UTC',
    'Daraz: 216 sellable products | site: 214 active',
    '  NEW  Wireless mouse (NPR 950)',
    '  NOT COPIED  Phone case, clear: already listed by another shop',
    '  NOT COPIED  Cable: 2 m, braided: already listed by another shop',
    '  NOT COPIED  Lamp: bad price, stock or picture',
    'content refreshed on 2 products',
  ].join('\n')
  assert.deepEqual(notCopied(note), [
    { reason: 'already listed by another shop', count: 2, names: ['Phone case, clear', 'Cable: 2 m, braided'], text: '2 products were not copied: already listed by another shop' },
    { reason: 'bad price, stock or picture', count: 1, names: ['Lamp'], text: '1 product was not copied: bad price, stock or picture' },
  ])
  assert.deepEqual(notCopied(''), [])
  assert.deepEqual(notCopied(null), [])
  assert.deepEqual(notCopied('Daraz returned an error: NOT COPIED is not a line here'), [])
})

test('a NOT COPIED line cut off by the note\'s length is still counted', () => {
  const cut = notCopied('  NOT COPIED  Phone case: already listed by another shop\r\n  NOT COPIED  A very long na')
  assert.equal(cut.reduce((n, g) => n + g.count, 0), 2)
  assert.equal(cut[1].text, '1 product was not copied')
  assert.deepEqual(cut[1].names, ['A very long na'])
})

test('stock is a count, "sold out", or "always available"', () => {
  assert.equal(stockText({ trackInventory: true, stock: 12 }), '12 in stock')
  assert.equal(stockText({ trackInventory: true, stock: 0 }), 'Sold out')
  assert.equal(stockText({ trackInventory: true, stock: -2 }), 'Sold out')
  assert.equal(stockText({ trackInventory: false, stock: 0 }), 'Always available')
})

test('a sale price is shown only when it is below the price', () => {
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 800 }), { now: 800, was: 1000 })
  assert.deepEqual(shownPrice({ price: 1000, salePrice: null }), { now: 1000, was: null })
  assert.deepEqual(shownPrice({ price: 1000, salePrice: 1000 }), { now: 1000, was: null })
})

test('the list offers the five states the server knows', () => {
  assert.deepEqual(PRODUCT_STATES.map(s => s.value), ['', 'visible', 'hidden', 'soldout', 'blocked'])
  assert.deepEqual(PRODUCT_STATES.map(s => s.label), ['All', 'Visible', 'Hidden', 'Sold out', 'Blocked'])
})

test('the pause sentence: a seller is told about products and the store, the platform keeps its wording', () => {
  assert.equal(pauseSentence(false), PAUSE_VENDOR)
  assert.equal(pauseSentence(true), PAUSE_PLATFORM)
  assert.equal(PAUSE_VENDOR, "Pausing stops copying this shop's Daraz orders and products, and shows 'not taking orders right now' on the store.")
  assert.equal(PAUSE_PLATFORM, "Pausing stops copying this shop's Daraz orders. It does not change your products.")
})

// -- The blacklist (Task 8) ---------------------------------------------------

test('blocked is a product state and the summary counts it apart', () => {
  assert.ok(PRODUCT_STATES.some(s => s.value === 'blocked' && s.label === 'Blocked'))
  assert.equal(blockedLine({ blocked: 3 }), '3 blocked by Bala Pasa')
  assert.equal(blockedLine({ blocked: 1 }), '1 blocked by Bala Pasa')
  assert.equal(blockedLine({ blocked: 0 }), null)
  assert.equal(blockedLine({}), null)
  // The copy line carries it beside the product count, which is unchanged.
  const copy = copyStatus(shop({ blocked: 2 }), false)
  assert.equal(copy.blocked, '2 blocked by Bala Pasa')
  assert.equal(copy.products, '214 products')
  assert.equal(copyStatus(shop(), false).blocked, null)
  assert.equal(copyStatus(shop({ catalogStatus: 'FAILED', blocked: 4 }), false).blocked, '4 blocked by Bala Pasa')
  assert.equal(copyStatus(shop({ catalogSyncedAt: null, blocked: 4 }), false).blocked, '4 blocked by Bala Pasa')
})

test('a blocked line in the catalog note groups under its own reason', () => {
  const groups = notCopied([
    '  NOT COPIED  Seed lamp: blocked by Bala Pasa',
    '  NOT COPIED  Seed mug: looks like a blocked item',
    '  NOT COPIED  Seed kettle: blocked by Bala Pasa',
    '  NOT COPIED  Seed fan: already listed by another shop',
  ].join('\n'))
  assert.deepEqual(groups.map(g => [g.reason, g.count, g.names]), [
    ['blocked by Bala Pasa', 2, ['Seed lamp', 'Seed kettle']],
    ['looks like a blocked item', 1, ['Seed mug']],
    ['already listed by another shop', 1, ['Seed fan']],
  ])
  assert.equal(groups[0].text, '2 products were not copied: blocked by Bala Pasa')
})

test('the not-copied reasons agree with blacklist.ts', () => {
  assert.ok(NOT_COPIED_REASONS.includes(NOT_COPIED_BLOCKED))
  assert.ok(NOT_COPIED_REASONS.includes(NOT_COPIED_LOOKALIKE))
  // And with the catalog job that writes the lines.
  assert.equal(JOB_BLOCKED, NOT_COPIED_BLOCKED)
  assert.equal(JOB_LOOKALIKE, NOT_COPIED_LOOKALIKE)
  const { lines } = withoutBlocked(
    [{ sku: 'DZ-1', name: 'Seed lamp' }, { sku: 'DZ-2', name: 'Seed mug' }],
    { blocked: new Set(['DZ-1']), lookalike: new Set(['DZ-2']) },
  )
  assert.deepEqual(notCopied(lines.join('\n')).map(g => [g.reason, g.names]), [[NOT_COPIED_BLOCKED, ['Seed lamp']], [NOT_COPIED_LOOKALIKE, ['Seed mug']]])
})

// -- Selling on the website (vendor selling, Task 13) --

test('a selling shop shows its website orders of the day against its limit', () => {
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3, dailyOrderLimit: 10 }), false, true), '3 of 10 today')
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 0, dailyOrderLimit: 10 }), false, true), '0 of 10 today')
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 4, dailyOrderLimit: null }), false, true), '4 today, no daily limit')
})

test('a seller shop that has not started selling keeps the not-opened sentence', () => {
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3 }), false), NOT_OPEN_YET)
  assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3 }), false, false), NOT_OPEN_YET)
  assert.equal(NOT_OPEN_YET, 'selling on the website has not opened yet.')
})

test("a platform shop's line is what it was: N today, or N of M today", () => {
  for (const selling of [undefined, false, true]) {
    assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3, dailyOrderLimit: null }), true, selling), '3 today')
    assert.equal(websiteOrdersLine(shop({ websiteOrdersToday: 3, dailyOrderLimit: 10 }), true, selling), '3 of 10 today')
  }
})

test('a selling shop that is closed is told the true reason, in words', () => {
  assert.equal(sellingClosedLine(null, null, true), null)
  assert.match(sellingClosedLine('limit', null, true), /limit/)
  assert.match(sellingClosedLine('paused', null, true), /paused/)
  assert.match(sellingClosedLine('stale', null, true), /36 hours/)
  assert.match(sellingClosedLine('busy', 'credit', true), /Top up/)
  // A manager is told without being sent to a page they cannot open.
  assert.match(sellingClosedLine('busy', 'credit', false), /Ask the owner to top up/)
  assert.doesNotMatch(sellingClosedLine('busy', 'credit', false), /Top up to/)
  assert.match(sellingClosedLine('busy', 'backlog', true), /Accept or reject/)
  assert.match(sellingClosedLine('hidden', null, true), /not listed/)
  for (const r of ['limit', 'paused', 'stale', 'hidden']) assert.match(sellingClosedLine(r, null, true), /^Not taking website orders: /)
})

test('a product the seller marked sold out on the website says so in place of its stock', () => {
  assert.equal(SOLD_OUT_HERE, 'Sold out on the website (your switch)')
  assert.equal(stockText({ trackInventory: true, stock: 0, soldOutHereAt: '2026-12-01T10:00:00Z' }), SOLD_OUT_HERE)
  assert.equal(stockText({ trackInventory: false, stock: 0, soldOutHereAt: '2026-12-01T10:00:00Z' }), SOLD_OUT_HERE)
  // Unmarked (and every house product): what it was.
  assert.equal(stockText({ trackInventory: true, stock: 4, soldOutHereAt: null }), '4 in stock')
  assert.equal(stockText({ trackInventory: true, stock: 0 }), 'Sold out')
  assert.equal(stockText({ trackInventory: false, stock: 0 }), 'Always available')
})

test('old Daraz prices are named with their age; fresh ones and none are not', () => {
  const now = Date.parse('2026-12-08T06:00:00Z')
  assert.equal(figuresAgeNote('2026-11-26T01:00:00Z', now), 'Daraz prices last copied 12 days ago')
  assert.equal(figuresAgeNote(new Date('2026-12-06T05:00:00Z'), now), 'Daraz prices last copied 2 days ago')
  for (const fresh of ['2026-12-08T01:00:00Z', '2026-12-06T07:00:00Z', null, undefined, '', 'not a date']) assert.equal(figuresAgeNote(fresh, now), null, String(fresh))
})
