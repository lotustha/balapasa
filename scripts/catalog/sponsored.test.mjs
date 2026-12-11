import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SLOTS, SLOT_DEFAULTS, LOW_LIMIT_WARNING, shareLine, whatIsBought, dayOutcome, hiddenDaysRefund, hoursShown,
  parseBooking, bookingPrice, overlapping, running, refundPaisa, takeTurns, placeInList, placeInRow, tickOutcome,
} from './sponsored.mjs'

const booking = (id, over = {}) => ({
  id, slotKey: 'CATEGORY_PRODUCT', status: 'BOOKED', categoryId: 'phones', startDay: '2026-12-10', endDay: '2026-12-14',
  days: 5, pricePaisa: 100000, house: false, ...over,
})

// ── Buying ───────────────────────────────────────────────────────────────────

test('three days at Rs 200 a day cost 60000 paisa', () => {
  assert.equal(bookingPrice(20000, 3), 60000)
  const parsed = parseBooking({ slot: 'CATEGORY_PRODUCT', productId: 'p1', startDay: '2026-12-10', days: 3 }, '2026-12-10')
  assert.equal(parsed.error, undefined)
  assert.equal(parsed.endDay, '2026-12-12')
  assert.equal(bookingPrice(SLOT_DEFAULTS.CATEGORY_PRODUCT.pricePaisaPerDay, parsed.days), 60000)
})

test('31 days and a start day in the past are refused', () => {
  assert.ok(parseBooking({ slot: 'SEARCH_PRODUCT', productId: 'p1', startDay: '2026-12-10', days: 31 }, '2026-12-10').error)
  assert.ok(parseBooking({ slot: 'SEARCH_PRODUCT', productId: 'p1', startDay: '2026-12-09', days: 3 }, '2026-12-10').error)
  assert.ok(parseBooking({ slot: 'SEARCH_PRODUCT', productId: 'p1', startDay: '2026-12-10', days: 0 }, '2026-12-10').error)
  assert.ok(parseBooking({ slot: 'SEARCH_PRODUCT', productId: 'p1', startDay: '2026-12-10', days: 2.5 }, '2026-12-10').error)
  assert.ok(parseBooking({ slot: 'NOPE', productId: 'p1', startDay: '2026-12-10', days: 3 }, '2026-12-10').error)
  assert.ok(parseBooking({ slot: 'HOME_SHOP', startDay: '2026-12-10', days: 3 }, '2026-12-10').error)
  assert.ok(parseBooking({ slot: 'SEARCH_PRODUCT', productId: 'p1', startDay: '2026-02-30', days: 3 }, '2026-12-10').error)
  const ok = parseBooking({ slot: 'HOME_SHOP', shopId: 's1', startDay: '2026-12-31', days: 30 }, '2026-12-10')
  assert.deepEqual(ok, { slotKey: 'HOME_SHOP', target: 'shop', productId: null, shopId: 's1', startDay: '2026-12-31', endDay: '2027-01-29', days: 30 })
})

test('two bookings on overlapping days fill a capacity of two and a third is counted over', () => {
  const held = [booking('a', { startDay: '2026-12-10', endDay: '2026-12-12' }), booking('b', { startDay: '2026-12-12', endDay: '2026-12-15' })]
  assert.equal(overlapping(held, '2026-12-12', '2026-12-13', 'phones'), 2)
  assert.ok(overlapping(held, '2026-12-12', '2026-12-13', 'phones') >= SLOT_DEFAULTS.CATEGORY_PRODUCT.capacity)
  assert.equal(overlapping(held, '2026-12-13', '2026-12-20', 'phones'), 1)
  // A cancelled booking takes nothing.
  assert.equal(overlapping([...held, booking('c', { status: 'CANCELLED' })], '2026-12-12', '2026-12-12', 'phones'), 2)
})

test('bookings in different categories do not compete', () => {
  const held = [booking('a'), booking('b')]
  assert.equal(overlapping(held, '2026-12-10', '2026-12-14', 'shoes'), 0)
  assert.equal(overlapping(held, '2026-12-10', '2026-12-14', 'phones'), 2)
})

test('a booking runs on its first and last day and not the day after', () => {
  const b = booking('a', { startDay: '2026-12-10', endDay: '2026-12-12' })
  assert.deepEqual(running([b], '2026-12-09'), [])
  assert.deepEqual(running([b], '2026-12-10'), [b])
  assert.deepEqual(running([b], '2026-12-12'), [b])
  assert.deepEqual(running([b], '2026-12-13'), [])
  assert.deepEqual(running([{ ...b, status: 'CANCELLED' }], '2026-12-11'), [])
})

test('cancelling before the start refunds everything, on day 2 of 5 refunds three days, after the end nothing', () => {
  const b = booking('a', { startDay: '2026-12-10', endDay: '2026-12-14', days: 5, pricePaisa: 100000 })
  assert.equal(refundPaisa(b, '2026-12-09'), 100000)
  assert.equal(refundPaisa(b, '2026-12-11'), 60000)
  assert.equal(refundPaisa(b, '2026-12-15'), 0)
  assert.equal(refundPaisa({ ...b, house: true }, '2026-12-09'), 0)
})

test('cancelling a booking on its last day refunds nothing and that is not an error', () => {
  const b = booking('a', { startDay: '2026-12-10', endDay: '2026-12-14' })
  assert.equal(refundPaisa(b, '2026-12-14'), 0)
})

// ── What is sold, in words ───────────────────────────────────────────────────

test("every default capacity equals its slot's number of positions", () => {
  assert.deepEqual(Object.keys(SLOT_DEFAULTS).sort(), Object.keys(SLOTS).sort())
  for (const [key, slot] of Object.entries(SLOTS)) assert.equal(SLOT_DEFAULTS[key].capacity, slot.positions.length, key)
})

test('a capacity within the positions reads "to itself", and five bookings on two positions read "shares 2 positions with up to 4 other bookings"', () => {
  assert.equal(shareLine(2, 2), 'It has the position to itself.')
  assert.equal(shareLine(1, 2), 'It has the position to itself.')
  assert.equal(shareLine(5, 2), 'It shares 2 positions with up to 4 other bookings and is shown in turn.')
  assert.equal(shareLine(3, [1, 6]), 'It shares 2 positions with up to 2 other bookings and is shown in turn.')
})

test('the dialog names the website, the first page and the default sort, and adds the limit sentence for a shop limited to 10 a day', () => {
  const text = whatIsBought('CATEGORY_PRODUCT', { place: 'Phones', startDay: '2026-12-12', endDay: '2026-12-14', capacity: 2, dailyLimit: 10 })
  assert.match(text, /on the website/)
  assert.match(text, /first page of the category/)
  assert.match(text, /in the default sort/)
  assert.match(text, /from 12 December to 14 December/)
  assert.match(text, /It has the position to itself\./)
  assert.match(text, /It is not shown in the mobile app\./)
  assert.match(text, /Your shop takes at most 10 website orders a day\. The advertisement stops showing for the rest of a day once that limit is reached\./)
  const search = whatIsBought('SEARCH_PRODUCT', { startDay: '2026-12-12', endDay: '2026-12-12', capacity: 2, dailyLimit: null })
  assert.match(search, /first page of matching search results/)
  assert.doesNotMatch(search, /website orders a day/)
  assert.doesNotMatch(whatIsBought('CATEGORY_PRODUCT', { place: 'Phones', startDay: '2026-12-12', endDay: '2026-12-14', capacity: 2, dailyLimit: LOW_LIMIT_WARNING + 1 }), /website orders a day/)
  assert.match(whatIsBought('HOME_SHOP', { startDay: '2026-12-12', endDay: '2026-12-14', capacity: 1, dailyLimit: 30 }), /^Your shop is shown/)
})

// ── The record of what was shown ─────────────────────────────────────────────

test('a day hidden at every tick by the limit is platform-hidden, a day hidden once by being sold out is not', () => {
  assert.equal(dayOutcome({ ticks: 288, shownTicks: 0, platformHiddenTicks: 288 }), 'platform-hidden')
  assert.equal(dayOutcome({ ticks: 288, shownTicks: 0, platformHiddenTicks: 287 }), 'seller-hidden')
  assert.equal(dayOutcome({ ticks: 288, shownTicks: 1, platformHiddenTicks: 287 }), 'shown')
  assert.equal(dayOutcome({ ticks: 0, shownTicks: 0, platformHiddenTicks: 0 }), 'no-data')
})

test('two platform-hidden days of a five-day booking give two fifths back', () => {
  const b = booking('a', { days: 5, pricePaisa: 100000 })
  const rows = [
    { day: '2026-12-10', ticks: 10, shownTicks: 0, platformHiddenTicks: 10 },
    { day: '2026-12-11', ticks: 10, shownTicks: 4, platformHiddenTicks: 6 },
    { day: '2026-12-12', ticks: 10, shownTicks: 0, platformHiddenTicks: 10 },
    { day: '2026-12-13', ticks: 10, shownTicks: 10, platformHiddenTicks: 0 },
  ]
  assert.equal(hiddenDaysRefund(b, rows), 40000)
  assert.equal(hiddenDaysRefund({ ...b, house: true }, rows), 0)
  // Never more than the price, and a day outside the booking counts for nothing.
  assert.equal(hiddenDaysRefund(b, [...rows, { day: '2026-12-20', ticks: 10, shownTicks: 0, platformHiddenTicks: 10 }]), 40000)
})

test('a day with no tick recorded gives nothing back', () => {
  const b = booking('a')
  assert.equal(hiddenDaysRefund(b, [{ day: '2026-12-10', ticks: 0, shownTicks: 0, platformHiddenTicks: 0 }]), 0)
  assert.equal(hiddenDaysRefund(b, []), 0)
})

test('hours shown are rounded to whole hours', () => {
  assert.equal(hoursShown([{ shownTicks: 30 }, { shownTicks: 6 }], 12), 'shown about 3 hours')
  assert.equal(hoursShown([{ shownTicks: 12 }], 12), 'shown about 1 hour')
  assert.equal(hoursShown([], 12), 'shown about 0 hours')
})

// ── Turns ────────────────────────────────────────────────────────────────────

const HOUR = 3_600_000
// Midnight in Nepal, 10 December 2026 (UTC+5:45).
const NEPAL_MIDNIGHT = Date.UTC(2026, 11, 9, 18, 15)

test('with three candidates and two positions every candidate is shown in two hours out of three', () => {
  const candidates = [{ bookingId: 'c' }, { bookingId: 'a' }, { bookingId: 'b' }]
  const seen = { a: 0, b: 0, c: 0 }
  for (let h = 0; h < 72; h++) {
    const shown = takeTurns(candidates, [1, 6], new Date(NEPAL_MIDNIGHT + h * HOUR))
    assert.equal(shown.length, 2)
    for (const c of shown) seen[c.bookingId]++
  }
  assert.deepEqual(seen, { a: 48, b: 48, c: 48 })
})

test('with four candidates and two positions no booking gets the same hours two days running', () => {
  const candidates = ['a', 'b', 'c', 'd'].map(bookingId => ({ bookingId }))
  const hoursOf = (day, id) => {
    const hours = []
    for (let h = 0; h < 24; h++) {
      const at = new Date(NEPAL_MIDNIGHT + (day * 24 + h) * HOUR)
      if (takeTurns(candidates, [1, 6], at).some(c => c.bookingId === id)) hours.push(h)
    }
    return hours.join(',')
  }
  for (let day = 1; day < 10; day++) {
    for (const id of ['a', 'b', 'c', 'd']) assert.notEqual(hoursOf(day, id), hoursOf(day - 1, id), `${id} on day ${day}`)
  }
})

test('the same hour of the same day gives the same order', () => {
  const candidates = ['e', 'a', 'd', 'b', 'c'].map(bookingId => ({ bookingId }))
  const at = new Date(NEPAL_MIDNIGHT + 13 * HOUR + 5 * 60_000)
  const later = new Date(NEPAL_MIDNIGHT + 13 * HOUR + 55 * 60_000)
  assert.deepEqual(takeTurns(candidates, [1, 6], at), takeTurns([...candidates].reverse(), [1, 6], later))
  // Fewer candidates than positions: all of them.
  assert.equal(takeTurns(candidates.slice(0, 1), [1, 6], at).length, 1)
  assert.deepEqual(takeTurns([], [1, 6], at), [])
})

// ── Placing ──────────────────────────────────────────────────────────────────

const organic = Array.from({ length: 24 }, (_, i) => `o${i + 1}`)

test('a sponsored card is added at card 2 and card 7 and the organic order is unchanged', () => {
  const { ids, sponsoredIds } = placeInList(organic, ['s1', 's2'], SLOTS.CATEGORY_PRODUCT.positions)
  assert.equal(ids.length, 26)
  assert.equal(ids[0], 'o1')
  assert.equal(ids[1], 's1')
  assert.equal(ids[6], 's2')
  assert.deepEqual(ids.filter(id => !sponsoredIds.has(id)), organic)
  assert.deepEqual([...sponsoredIds], ['s1', 's2'])
})

test('a product shown as sponsored is not shown again in its organic place', () => {
  const { ids } = placeInList(organic, ['o10'], SLOTS.SEARCH_PRODUCT.positions)
  assert.equal(ids.length, 24)
  assert.equal(ids[1], 'o10')
  assert.equal(ids.filter(id => id === 'o10').length, 1)
})

test('a list of one organic result gets its sponsored card after it, not before', () => {
  assert.deepEqual(placeInList(['o1'], ['s1'], [1, 6]).ids, ['o1', 's1'])
  assert.deepEqual(placeInList(['o1'], ['s1', 's2'], [1, 6]).ids, ['o1', 's1', 's2'])
  assert.deepEqual(placeInList(organic, [], [1, 6]).ids, organic)
})

test('a row of eight stays eight', () => {
  const row = Array.from({ length: 8 }, (_, i) => ({ id: `o${i + 1}` }))
  const out = placeInRow(row, [{ id: 's1' }, { id: 's2' }], SLOTS.HOME_PRODUCT.positions, 8)
  assert.equal(out.length, 8)
  assert.equal(out[0].id, 'o1')
  assert.equal(out[1].id, 's1')
  assert.equal(out[5].id, 's2')
  // Sponsored already in the row: it moves, the row does not grow.
  const moved = placeInRow(row, [{ id: 'o8' }], SLOTS.HOME_SHOP.positions, 8)
  assert.deepEqual(moved.map(r => r.id), ['o1', 'o8', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7'])
  assert.deepEqual(placeInRow(row, [], [1, 5], 8), row)
})

test('the charge must be the total the vendor confirmed', async () => {
  const { quoteMatches } = await import('./sponsored.mjs')
  assert.equal(quoteMatches(60000, 60000), true)
  assert.equal(quoteMatches(60000, 600000), false)     // the admin raised the price meanwhile
  assert.equal(quoteMatches('60000', 60000), true)
  assert.equal(quoteMatches(undefined, 60000), false)  // nothing confirmed: never charged blind
  assert.equal(quoteMatches(null, 0), true)            // a free slot needs no confirmation
})

test('a product or shop already booked in that slot on any of those days cannot be booked again', async () => {
  const { sameTargetBooked } = await import('./sponsored.mjs')
  const held = [{ status: 'BOOKED', startDay: '2026-12-10', endDay: '2026-12-12', productId: 'p1', shopId: 's1' }]
  assert.equal(sameTargetBooked(held, { productId: 'p1', shopId: 's1', startDay: '2026-12-12', endDay: '2026-12-14' }), true)
  assert.equal(sameTargetBooked(held, { productId: 'p1', shopId: 's1', startDay: '2026-12-13', endDay: '2026-12-14' }), false)
  assert.equal(sameTargetBooked(held, { productId: 'p2', shopId: 's1', startDay: '2026-12-10', endDay: '2026-12-10' }), false)
  assert.equal(sameTargetBooked(held, { productId: null, shopId: 's1', startDay: '2026-12-11', endDay: '2026-12-11' }), false)
  assert.equal(sameTargetBooked([{ ...held[0], productId: null }], { productId: null, shopId: 's1', startDay: '2026-12-11', endDay: '2026-12-11' }), true)
  assert.equal(sameTargetBooked([{ ...held[0], status: 'CANCELLED' }], { productId: 'p1', shopId: 's1', startDay: '2026-12-11', endDay: '2026-12-11' }), false)
})

test('one product booked twice is placed once in a list and in a row', async () => {
  const { placeInList, placeInRow } = await import('./sponsored.mjs')
  const { ids } = placeInList(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], ['x', 'x'], [1, 6])
  assert.equal(ids.filter(i => i === 'x').length, 1)
  const row = placeInRow(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(id => ({ id })), [{ id: 'x' }, { id: 'x' }], [1, 5], 8)
  assert.equal(row.filter(r => r.id === 'x').length, 1)
  assert.equal(row.length, 8)
})

test('tickOutcome: listings switched off count as the platform hiding the booking', () => {
  // Marketplace off: the owner's switch hides every booking, so the seller is owed the day.
  assert.deepEqual(tickOutcome({ marketplace: false, blocked: false }), { shown: false, platform: true })
  // A product the admin blocked is never the platform's brake, switch or not.
  assert.deepEqual(tickOutcome({ marketplace: false, blocked: true }), { shown: false, platform: false })
  // Marketplace on: the existing rules decide.
  assert.deepEqual(tickOutcome({ marketplace: true, blocked: false, ready: true, open: true, brakesOnly: false }), { shown: true, platform: false })
  assert.deepEqual(tickOutcome({ marketplace: true, blocked: false, ready: true, open: false, brakesOnly: true }), { shown: false, platform: true })
  assert.deepEqual(tickOutcome({ marketplace: true, blocked: false, ready: true, open: false, brakesOnly: false }), { shown: false, platform: false })
  assert.deepEqual(tickOutcome({ marketplace: true, blocked: false, ready: false, open: true, brakesOnly: true }), { shown: false, platform: false })
  assert.deepEqual(tickOutcome({ marketplace: true, blocked: true, ready: false, open: false, brakesOnly: false }), { shown: false, platform: false })
})

test('a whole day with listings switched off is refunded at settlement', () => {
  const b = { house: false, startDay: '2026-12-10', endDay: '2026-12-14', days: 5, pricePaisa: 100000 }
  const off = tickOutcome({ marketplace: false, blocked: false })
  const row = day => ({ day, ticks: 288, shownTicks: off.shown ? 288 : 0, platformHiddenTicks: off.platform ? 288 : 0 })
  assert.equal(hiddenDaysRefund(b, [row('2026-12-12'), row('2026-12-13')]), 40000)
})
