/**
 * Sponsored positions, pure: what a slot is, what a booking costs and gives back, whose turn it is,
 * and where a sponsored card goes in a list or a row. No imports, no clock: the caller passes the
 * day ('YYYY-MM-DD', the date in Nepal) or the moment.
 *
 * Amounts are integer paisa. Positions are 0-based places in a list (1 is the second card): the
 * first organic result is never displaced.
 */

export const SLOTS = Object.freeze({
  HOME_PRODUCT: Object.freeze({ positions: Object.freeze([1, 5]), target: 'product' }),
  HOME_SHOP: Object.freeze({ positions: Object.freeze([1]), target: 'shop' }),
  CATEGORY_PRODUCT: Object.freeze({ positions: Object.freeze([1, 6]), target: 'product' }),
  SEARCH_PRODUCT: Object.freeze({ positions: Object.freeze([1, 6]), target: 'product' }),
})

// capacity equals the number of positions for every slot: what is sold is a position, not a share of one.
export const SLOT_DEFAULTS = Object.freeze({
  HOME_PRODUCT: Object.freeze({ pricePaisaPerDay: 50000, capacity: 2 }),
  HOME_SHOP: Object.freeze({ pricePaisaPerDay: 50000, capacity: 1 }),
  CATEGORY_PRODUCT: Object.freeze({ pricePaisaPerDay: 20000, capacity: 2 }),
  SEARCH_PRODUCT: Object.freeze({ pricePaisaPerDay: 20000, capacity: 2 }),
})

/** A shop whose daily order limit is this or lower is warned at buy time. */
export const LOW_LIMIT_WARNING = 30
export const MAX_DAYS = 30
/** The tick runs every five minutes: twelve ticks are an hour. */
export const TICKS_PER_HOUR = 12

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar day as 'YYYY-MM-DD', or false. */
export function isDay(v) {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export function addDays(day, n) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from a to b (b − a). */
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
}

/** The date in Nepal of a moment. */
export function nepalDayOf(at) {
  return new Date(at.getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10)
}

const countOf = positions => (Array.isArray(positions) ? positions.length : Number(positions))

/** The dialog's sentence about sharing. */
export function shareLine(capacity, positions) {
  const n = countOf(positions)
  if (capacity <= n) return 'It has the position to itself.'
  return `It shares ${n} positions with up to ${capacity - 1} other bookings and is shown in turn.`
}

const longDay = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/**
 * What the Buy dialog says is bought, with the real figures.
 * o: { place?: string (the category's name), startDay, endDay, capacity, dailyLimit: number | null }
 */
export function whatIsBought(slotKey, o) {
  const slot = SLOTS[slotKey]
  if (!slot) throw new Error(`unknown slot ${slotKey}`)
  const when = `from ${longDay(o.startDay)} to ${longDay(o.endDay)}`
  const share = shareLine(o.capacity, slot.positions)
  const parts = []
  if (slotKey === 'HOME_SHOP') {
    parts.push(`Your shop is shown in a Sponsored position in the homepage's Featured shops row ${when}, on the website.`)
    parts.push(share, 'It is not shown in the mobile app.', 'It is not shown while your shop is not taking orders.')
  } else {
    if (slotKey === 'HOME_PRODUCT') {
      parts.push(`Your product is shown in a Sponsored position in the homepage's Featured products row ${when}, on the website.`)
    } else if (slotKey === 'CATEGORY_PRODUCT') {
      const place = o.place ? `the ${o.place} category page` : 'its category page'
      parts.push(`Your product is shown in a Sponsored position on ${place} ${when}, on the website, on the first page of the category, in the default sort.`)
    } else {
      parts.push(`Your product is shown in a Sponsored position in search results ${when}, on the website, on the first page of matching search results, in the default sort.`)
    }
    parts.push(share, 'It is not shown in the mobile app.', 'It is not shown while it is sold out or while your shop is not taking orders.')
  }
  parts.push('A whole day on which your shop was at its daily order limit, or its backlog was full, from the first hour to the last is given back; shorter gaps are not.')
  if (o.dailyLimit != null && o.dailyLimit <= LOW_LIMIT_WARNING) {
    parts.push(`Your shop takes at most ${o.dailyLimit} website orders a day. The advertisement stops showing for the rest of a day once that limit is reached.`)
  }
  return parts.join(' ')
}

/**
 * One day's record. platform-hidden only when every tick of the day found the booking kept out
 * by the platform's own brakes (the daily limit, a full backlog).
 */
export function dayOutcome(row) {
  const ticks = Number(row.ticks) || 0
  if (ticks <= 0) return 'no-data'
  if ((Number(row.shownTicks) || 0) > 0) return 'shown'
  if ((Number(row.platformHiddenTicks) || 0) === ticks) return 'platform-hidden'
  return 'seller-hidden'
}

/**
 * One tick's verdict on a running booking. With the marketplace switched off the owner's switch is
 * what hides it, so the time is the platform's (the seller is owed the whole days). A product the
 * admin blocked is never the platform's brake. With the marketplace on: shown when ready and open;
 * the platform's when ready and only the platform's brakes keep it out.
 */
export function tickOutcome({ marketplace, blocked, ready = false, open = false, brakesOnly = false }) {
  if (blocked) return { shown: false, platform: false }
  if (!marketplace) return { shown: false, platform: true }
  const shown = Boolean(ready && open)
  return { shown, platform: !shown && Boolean(ready && brakesOnly) }
}

/**
 * The days given back: pricePaisa × (platform-hidden days) / days, whole paisa, rounded down. Only
 * days inside the booking count, each once. A house booking paid nothing and gets nothing.
 */
export function hiddenDaysRefund(booking, dayRows) {
  if (booking.house) return 0
  const hidden = new Set()
  for (const r of dayRows) {
    if (r.day < booking.startDay || r.day > booking.endDay) continue
    if (dayOutcome(r) === 'platform-hidden') hidden.add(r.day)
  }
  const n = Math.min(hidden.size, booking.days)
  return Math.floor((booking.pricePaisa * n) / booking.days)
}

/** For the Promote page: 'shown about N hours'. */
export function hoursShown(dayRows, ticksPerHour = TICKS_PER_HOUR) {
  const ticks = dayRows.reduce((s, r) => s + (Number(r.shownTicks) || 0), 0)
  const hours = Math.round(ticks / ticksPerHour)
  return `shown about ${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

const text = v => (typeof v === 'string' ? v.trim() : '')

/** The buy form: slot, its target, a first day of today or later, 1 to 30 days. */
export function parseBooking(raw, today) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const slotKey = text(r.slot)
  const slot = SLOTS[slotKey]
  if (!slot) return { error: 'Choose a sponsored position.' }
  const productId = slot.target === 'product' ? text(r.productId) : ''
  const shopId = slot.target === 'shop' ? text(r.shopId) : ''
  if (slot.target === 'product' && !productId) return { error: 'Choose a product.' }
  if (slot.target === 'shop' && !shopId) return { error: 'Choose a shop.' }
  const startDay = text(r.startDay)
  if (!isDay(startDay)) return { error: 'Choose the first day.' }
  if (startDay < today) return { error: 'The first day cannot be in the past.' }
  const days = typeof r.days === 'string' && /^\d+$/.test(r.days.trim()) ? Number(r.days.trim()) : r.days
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) return { error: `Choose 1 to ${MAX_DAYS} days.` }
  return {
    slotKey, target: slot.target, productId: productId || null, shopId: shopId || null,
    startDay, endDay: addDays(startDay, days - 1), days,
  }
}

/**
 * Whether the charge is the total the vendor was shown and confirmed (expectedPaisa, sent by the
 * Buy dialog). A price the admin changed in between is refused with the new figure, never charged.
 * A free booking needs no confirmation.
 */
export function quoteMatches(expectedPaisa, pricePaisa) {
  if (pricePaisa === 0) return true
  const n = typeof expectedPaisa === 'string' && /^\d+$/.test(expectedPaisa.trim()) ? Number(expectedPaisa.trim()) : expectedPaisa
  return Number.isInteger(n) && n === pricePaisa
}

/** Whether this product (or, for a shop slot, this shop) already holds a booking of the slot on one of the days. */
export function sameTargetBooked(held, b) {
  return held.some(h => h.status === 'BOOKED' && h.startDay <= b.endDay && h.endDay >= b.startDay
    && (b.productId ? h.productId === b.productId : !h.productId && h.shopId === b.shopId))
}

export function bookingPrice(pricePaisaPerDay, days) {
  return pricePaisaPerDay * days
}

/**
 * How many booked positions are taken on the busiest day of startDay..endDay. With a categoryId,
 * only bookings of that category count (category capacity is per category).
 */
export function overlapping(bookings, startDay, endDay, categoryId) {
  const live = bookings.filter(b => b.status === 'BOOKED' && b.startDay <= endDay && b.endDay >= startDay
    && (categoryId == null || b.categoryId === categoryId))
  let most = 0
  for (let day = startDay; day <= endDay; day = addDays(day, 1)) {
    const n = live.filter(b => b.startDay <= day && b.endDay >= day).length
    if (n > most) most = n
  }
  return most
}

/** Status BOOKED and startDay <= day <= endDay. */
export function running(bookings, day) {
  return bookings.filter(b => b.status === 'BOOKED' && b.startDay <= day && b.endDay >= day)
}

/** Full before the start; the unused whole days (after today) once it runs; 0 once ended. */
export function refundPaisa(booking, today) {
  if (booking.house) return 0
  if (today < booking.startDay) return booking.pricePaisa
  if (today >= booking.endDay) return 0
  const unused = daysBetween(today, booking.endDay)
  return Math.floor((booking.pricePaisa * unused) / booking.days)
}

const keyOf = x => (typeof x === 'string' ? x : x.bookingId ?? x.id)

/**
 * At most positions.length candidates, in turn. Sorted by booking id, then rotated by the whole
 * Nepal hours since the epoch plus a per-day offset of −23 × the Nepal day number: the rotation is
 * (hour of the day + day number), so it moves by exactly one each day whatever the number of
 * candidates. Without the day in it, a number of candidates that divides 24 would give one booking
 * the same hours every day, which can be the small hours of every night.
 */
export function takeTurns(candidates, positions, at) {
  const n = candidates.length
  const take = Math.min(countOf(positions), n)
  if (take === 0) return []
  const sorted = [...candidates].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0))
  const local = at.getTime() + NEPAL_OFFSET_MS
  const hours = Math.floor(local / HOUR_MS)
  const dayNumber = Math.floor(local / DAY_MS)
  const r = (((hours - 23 * dayNumber) % n) + n) % n
  return Array.from({ length: take }, (_, i) => sorted[(r + i) % n])
}

/**
 * A paged list's page with sponsored ids added at the positions (never past the end: a list of one
 * gets its card after it). A sponsored id is removed from its organic place first.
 */
// The same product booked twice (two bookings overlapping) is placed once.
const uniqueBy = (xs, key) => { const seen = new Set(); return xs.filter(x => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true }) }

export function placeInList(organicIds, sponsoredIn, positions) {
  const sponsored = uniqueBy(sponsoredIn, x => x)
  const sponsoredIds = new Set(sponsored)
  const ids = organicIds.filter(id => !sponsoredIds.has(id))
  sponsored.forEach((id, i) => {
    if (i >= positions.length) return
    ids.splice(Math.min(positions[i], ids.length), 0, id)
  })
  return { ids, sponsoredIds: new Set(sponsored.slice(0, positions.length)) }
}

/** A row of `take`: sponsored items at the positions, the organic ones (less any sponsored) fill the rest. */
export function placeInRow(organic, sponsoredIn, positions, take) {
  const sponsored = uniqueBy(sponsoredIn, x => (typeof x === 'string' ? x : x.id ?? keyOf(x)))
  const chosen = sponsored.slice(0, positions.length)
  const ids = new Set(chosen.map(keyOf))
  const row = organic.filter(x => !ids.has(keyOf(x)))
  chosen.forEach((x, i) => row.splice(Math.min(positions[i], row.length), 0, x))
  return row.slice(0, take)
}
