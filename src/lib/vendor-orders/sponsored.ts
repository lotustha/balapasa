// Sponsored positions (vendor-selling plan, Tasks 30 and 31): buying, cancelling, the admin's
// slots and house bookings, the candidates a list or a home row may show, and the tick's record of
// what was shown. The rules are pure in scripts/catalog/sponsored.mjs.
//
// Money moves only through moveCredit, inside the transaction that writes or flips the booking:
// a SPONSORED_CHARGE (refType SPONSORED) when a booking is bought, one SPONSORED_REFUND (refType
// SPONSORED) when it is cancelled with unused days, and one SPONSORED_REFUND (refType
// SPONSORED_DAYS) for the whole days the platform hid it (its own brakes, or sellers' listings
// switched off). The ledger's unique key
// (refType, refId, kind) makes each of the three happen at most once per booking. A house booking
// has no entry at all.
//
// With no sponsored_slots row nothing can be bought, and with no running booking nothing is shown:
// every reader below returns nothing before it reads anything else.
import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { txDb } from '@/lib/pg-adapter'
import type { VendorAccess } from '@/lib/vendor/access'
import { forbidden, notFound, type Result } from '@/lib/vendor/http'
import { requireVendor } from '@/lib/vendor/context'
import { getSellingSettings } from '@/lib/vendor-orders/settings'
import { getShopScope, loadShopScope } from '@/lib/catalog/scope'
import { shopState, type ShopScope } from '@/lib/catalog/shop-state'
import { sponsoredMatches, type ListingFilters } from '@/lib/catalog/listing'
import { searchMatches } from '@/lib/product-search'
import { moveCredit as moveCreditJs } from '../../../scripts/vendor/credit-sql.mjs'
import { formatRs } from '../../../scripts/vendor/credit-rules.mjs'
import {
  SLOTS, SLOT_DEFAULTS, TICKS_PER_HOUR, parseBooking as parseBookingJs, bookingPrice, quoteMatches, sameTargetBooked, overlapping, refundPaisa, hiddenDaysRefund, tickOutcome,
  hoursShown, dayOutcome, takeTurns, nepalDayOf, isDay,
} from '../../../scripts/catalog/sponsored.mjs'

type Db = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
type MoveIn = {
  vendorId: string; shopId?: string | null; kind: string; amountPaisa: number; floorPaisa?: number
  refType: string; refId: string; actorId?: string | null; note?: string | null
}
type MoveOut = { ok: true; crossed: 'closed' | 'reopened' | null } | { ok: false; reason: string }
const moveCredit = moveCreditJs as unknown as (db: Db, m: MoveIn) => Promise<MoveOut>
const rs = formatRs as unknown as (paisa: number) => string
type Parsed = { slotKey: string; target: 'product' | 'shop'; productId: string | null; shopId: string | null; startDay: string; endDay: string; days: number }
const parseBooking = parseBookingJs as unknown as (raw: unknown, today: string) => Parsed | { error: string }

export type SlotKey = keyof typeof SLOTS
export const SLOT_KEYS = Object.keys(SLOTS) as SlotKey[]
export const SOLD_OUT = 'No sponsored position is free on those days.'
export const NOT_ON_SALE = 'This sponsored position is not on sale.'
export const ALREADY_BOOKED = 'This is already booked in that position on some of those days.'
export const MARKETPLACE_CLOSED = "Sponsored positions can be bought once sellers' shops are shown on the website."
export const SLOT_PLACE: Record<SlotKey, string> = {
  HOME_PRODUCT: "Homepage: Featured products",
  HOME_SHOP: "Homepage: Featured shops",
  CATEGORY_PRODUCT: 'Category page',
  SEARCH_PRODUCT: 'Search results',
}

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 }
class Refusal extends Error { constructor(message: string, readonly status = 409) { super(message) } }
const rebuild = () => { try { revalidatePath('/', 'layout') } catch { /* outside a request */ } }
const isSlotKey = (v: unknown): v is SlotKey => typeof v === 'string' && Object.hasOwn(SLOTS, v)

interface BookingRow {
  id: string; slotKey: string; vendorId: string; shopId: string; productId: string | null; categoryId: string | null
  startDay: string; endDay: string; days: number; pricePaisa: number; status: string; house: boolean
  createdAt: Date; cancelledAt: Date | null; daysRefundedAt: Date | null
}
const BOOKING_SELECT = {
  id: true, slotKey: true, vendorId: true, shopId: true, productId: true, categoryId: true, startDay: true, endDay: true,
  days: true, pricePaisa: true, status: true, house: true, createdAt: true, cancelledAt: true, daysRefundedAt: true,
} as const

/** A raw sponsored_bookings row as the pure rules read it. */
function fromSql(r: Record<string, unknown>): BookingRow {
  return {
    id: String(r.id), slotKey: String(r.slot_key), vendorId: String(r.vendor_id), shopId: String(r.shop_id),
    productId: (r.product_id as string | null) ?? null, categoryId: (r.category_id as string | null) ?? null,
    startDay: String(r.start_day), endDay: String(r.end_day), days: Number(r.days), pricePaisa: Number(r.price_paisa),
    status: String(r.status), house: r.house === true, createdAt: r.created_at as Date,
    cancelledAt: (r.cancelled_at as Date | null) ?? null, daysRefundedAt: (r.days_refunded_at as Date | null) ?? null,
  }
}

// ── Slots ────────────────────────────────────────────────────────────────────

export interface SlotView {
  key: SlotKey; place: string; positions: number; exists: boolean; pricePaisaPerDay: number; capacity: number; onSale: boolean
}

/** All four slots: the stored row, or the defaults (not on sale, not stored) when there is none. */
export async function listSlots(): Promise<SlotView[]> {
  const rows = await prisma.sponsoredSlot.findMany()
  const byKey = new Map(rows.map(r => [r.key, r]))
  return SLOT_KEYS.map(key => {
    const row = byKey.get(key)
    return {
      key, place: SLOT_PLACE[key], positions: SLOTS[key].positions.length, exists: Boolean(row),
      pricePaisaPerDay: row?.pricePaisaPerDay ?? SLOT_DEFAULTS[key].pricePaisaPerDay,
      capacity: row?.capacity ?? SLOT_DEFAULTS[key].capacity,
      onSale: row?.onSale ?? false,
    }
  })
}

/** The admin sets a slot: price in whole rupees a day (0 or more), capacity 1 to 20, on sale or not. */
export async function updateSlot(key: string, raw: Record<string, unknown>): Promise<Result<SlotView>> {
  if (!isSlotKey(key)) return { ok: false, error: 'Not found', status: 404 }
  const current = (await listSlots()).find(s => s.key === key)!
  const int = (v: unknown) => (typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : v)
  let pricePaisaPerDay = current.pricePaisaPerDay
  let capacity = current.capacity
  let onSale = current.onSale
  if (raw.priceRs !== undefined) {
    const p = int(raw.priceRs)
    if (!Number.isInteger(p) || (p as number) < 0 || (p as number) > 100_000) return { ok: false, error: 'The price is whole rupees a day, from 0 to 100,000.', status: 400 }
    pricePaisaPerDay = (p as number) * 100
  }
  if (raw.capacity !== undefined) {
    const c = int(raw.capacity)
    if (!Number.isInteger(c) || (c as number) < 1 || (c as number) > 20) return { ok: false, error: 'The capacity is a whole number from 1 to 20.', status: 400 }
    capacity = c as number
  }
  if (raw.onSale !== undefined) {
    if (typeof raw.onSale !== 'boolean') return { ok: false, error: 'onSale is true or false.', status: 400 }
    onSale = raw.onSale
  }
  await prisma.sponsoredSlot.upsert({
    where: { key },
    create: { key, pricePaisaPerDay, capacity, onSale },
    update: { pricePaisaPerDay, capacity, onSale },
  })
  return { ok: true, data: { ...current, exists: true, pricePaisaPerDay, capacity, onSale } }
}

// ── Buying ───────────────────────────────────────────────────────────────────

/**
 * The capacity check and the insert, under the slot's advisory lock, inside the caller's
 * transaction. Throws SOLD_OUT when the busiest day of the range is full. House bookings count.
 */
async function takeCapacity(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  b: { slotKey: SlotKey; startDay: string; endDay: string; categoryId: string | null; productId: string | null; shopId: string },
): Promise<{ pricePaisaPerDay: number; capacity: number; onSale: boolean }> {
  await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', `sponsored:${b.slotKey}`)
  // Read under the lock: a price or capacity the admin changed a moment ago is the one used.
  const slot = await tx.sponsoredSlot.findUnique({ where: { key: b.slotKey }, select: { pricePaisaPerDay: true, capacity: true, onSale: true } })
  if (!slot) throw new Refusal(NOT_ON_SALE)
  const held = await tx.sponsoredBooking.findMany({
    where: { slotKey: b.slotKey, status: 'BOOKED', startDay: { lte: b.endDay }, endDay: { gte: b.startDay } },
    select: { status: true, startDay: true, endDay: true, categoryId: true, productId: true, shopId: true },
  })
  // One product (or shop) holds one position of a slot at a time: two would show it twice.
  if (sameTargetBooked(held, b)) throw new Refusal(ALREADY_BOOKED)
  const scoped = b.slotKey === 'CATEGORY_PRODUCT' ? b.categoryId : null
  if (overlapping(held, b.startDay, b.endDay, scoped) >= slot.capacity) throw new Refusal(SOLD_OUT)
  return slot
}

/**
 * An owner buys a position. 404 for the platform vendor and for a product or shop that is not
 * the vendor's (or not active, or blocked); 409 when the slot is not on sale, is full on one of
 * the days, or when the charge would leave available credit under the warn level (nothing is
 * written then). A slot priced at 0 books with no ledger entry.
 */
export async function buyBooking(access: VendorAccess, raw: unknown, now: Date = new Date()): Promise<Result<{ id: string; pricePaisa: number }>> {
  if (access.isPlatform) return { ok: false, error: 'Not found', status: 404 }
  if (!access.can('promo.manage')) return { ok: false, error: 'Forbidden', status: 403 }
  const today = nepalDayOf(now)
  const parsed = parseBooking(raw, today)
  if ('error' in parsed) return { ok: false, error: parsed.error, status: 400 }
  const slotKey = parsed.slotKey as SlotKey

  // Shops of this vendor the owner may still change: never a banned one.
  const own = access.shopIds.filter(id => !access.bannedShopIds.includes(id))
  let shopId: string
  let productId: string | null = null
  let categoryId: string | null = null
  if (parsed.target === 'product') {
    const product = await prisma.product.findFirst({
      where: { id: parsed.productId as string, shopId: { in: own }, isActive: true, blockedAt: null, reviewState: null },
      select: { id: true, shopId: true, categoryId: true },
    })
    if (!product || !product.shopId) return { ok: false, error: 'Not found', status: 404 }
    shopId = product.shopId
    productId = product.id
    // The category is the product's, read here, never the caller's.
    categoryId = slotKey === 'CATEGORY_PRODUCT' ? product.categoryId : null
  } else {
    if (!own.includes(parsed.shopId as string)) return { ok: false, error: 'Not found', status: 404 }
    shopId = parsed.shopId as string
  }

  const slotRow = await prisma.sponsoredSlot.findUnique({ where: { key: slotKey }, select: { onSale: true } })
  if (!slotRow?.onSale) return { ok: false, error: NOT_ON_SALE, status: 409 }
  // Nothing of a seller is shown while listings are off: a position bought then would show nothing.
  const scope = await getShopScope()
  if (!scope.marketplace) return { ok: false, error: MARKETPLACE_CLOSED, status: 409 }

  const settings = await getSellingSettings()
  const warnPaisa = settings.warnRs * 100
  try {
    const booking = await prisma.$transaction(async tx => {
      // Lock the vendor, shop and product rows: a ban, suspension, archive or block running now
      // either commits first (and is seen below, so nothing is bought) or waits for this booking
      // and then cancels it with its hook. A booking that can never show is never left charged.
      await tx.$executeRawUnsafe('SELECT id FROM vendors WHERE id = $1 FOR SHARE', access.vendorId)
      await tx.$executeRawUnsafe('SELECT id FROM shops WHERE id = $1 FOR SHARE', shopId)
      if (productId) await tx.$executeRawUnsafe('SELECT id FROM products WHERE id = $1 AND blocked_at IS NULL AND review_state IS NULL FOR SHARE', productId)
      const live = await tx.shop.count({
        where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null, vendor: { status: 'ACTIVE' } },
      })
      if (live !== 1) throw new Refusal('Not found', 404)
      if (productId && await tx.product.count({ where: { id: productId, shopId, isActive: true, blockedAt: null, reviewState: null } }) !== 1) {
        throw new Refusal('Not found', 404)
      }
      const slot = await takeCapacity(tx, { slotKey, startDay: parsed.startDay, endDay: parsed.endDay, categoryId, productId, shopId })
      if (!slot.onSale) throw new Refusal(NOT_ON_SALE)
      const pricePaisa = bookingPrice(slot.pricePaisaPerDay, parsed.days)
      // Only the total the vendor confirmed is charged; a price changed meanwhile is refused.
      if (!quoteMatches((raw as { expectedPricePaisa?: unknown } | null)?.expectedPricePaisa, pricePaisa)) {
        throw new Refusal(`The price changed: ${parsed.days} ${parsed.days === 1 ? 'day costs' : 'days cost'} ${rs(pricePaisa)} now. Check the total and buy again.`)
      }
      const created = await tx.sponsoredBooking.create({
        data: {
          slotKey, vendorId: access.vendorId, shopId, productId, categoryId, startDay: parsed.startDay, endDay: parsed.endDay,
          days: parsed.days, pricePaisa, status: 'BOOKED', house: false, createdBy: access.profileId,
        },
        select: { id: true, pricePaisa: true },
      })
      if (pricePaisa > 0) {
        // The warn level is the floor of this charge: an advertisement is never what closes a shop.
        const r = await moveCredit(txDb(tx), {
          vendorId: access.vendorId, shopId, kind: 'SPONSORED_CHARGE', amountPaisa: pricePaisa, floorPaisa: warnPaisa,
          refType: 'SPONSORED', refId: created.id, actorId: access.profileId,
        })
        if (!r.ok) throw new Refusal(`Top up first: this would leave your credit under ${rs(warnPaisa)}.`)
      }
      return created
    }, TX_OPTIONS)
    rebuild()
    return { ok: true, data: booking }
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message, status: e.status }
    throw e
  }
}

/**
 * The admin books a position for a platform shop, at no charge and with no ledger entry. It takes
 * capacity like any other booking. The slot must exist; it need not be on sale.
 */
export async function houseBooking(adminId: string, raw: unknown, now: Date = new Date()): Promise<Result<{ id: string }>> {
  const parsed = parseBooking(raw, nepalDayOf(now))
  if ('error' in parsed) return { ok: false, error: parsed.error, status: 400 }
  const slotKey = parsed.slotKey as SlotKey
  const scope = await loadShopScope()
  let shopId: string | null = null
  let productId: string | null = null
  let categoryId: string | null = null
  if (parsed.target === 'product') {
    const product = await prisma.product.findFirst({
      where: { id: parsed.productId as string, isActive: true, blockedAt: null, reviewState: null, OR: [{ shopId: { in: scope.platformShopIds } }, { shopId: null }] },
      select: { id: true, shopId: true, categoryId: true },
    })
    if (!product) return { ok: false, error: 'A product of the website\'s own shops, active, is needed.', status: 404 }
    shopId = product.shopId ?? scope.houseShopId
    productId = product.id
    categoryId = slotKey === 'CATEGORY_PRODUCT' ? product.categoryId : null
  } else if (scope.platformShopIds.includes(parsed.shopId as string)) {
    shopId = parsed.shopId as string
  }
  if (!shopId) return { ok: false, error: "One of the website's own shops is needed.", status: 404 }
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { vendorId: true } })
  if (!shop) return { ok: false, error: 'Not found', status: 404 }
  try {
    const booking = await prisma.$transaction(async tx => {
      await takeCapacity(tx, { slotKey, startDay: parsed.startDay, endDay: parsed.endDay, categoryId, productId, shopId: shopId as string })
      return tx.sponsoredBooking.create({
        data: {
          slotKey, vendorId: shop.vendorId, shopId: shopId as string, productId, categoryId, startDay: parsed.startDay,
          endDay: parsed.endDay, days: parsed.days, pricePaisa: 0, status: 'BOOKED', house: true, createdBy: adminId,
          // Nothing was paid, so there are no days to give back.
          daysRefundedAt: now,
        },
        select: { id: true },
      })
    }, TX_OPTIONS)
    rebuild()
    return { ok: true, data: booking }
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message, status: e.status }
    throw e
  }
}

// ── Cancelling, and the days given back ──────────────────────────────────────

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

/**
 * Inside the caller's transaction, on a booking row it holds: the whole days before `beforeDay`
 * that the platform's brakes hid from the first tick to the last, as one SPONSORED_REFUND
 * (refType SPONSORED_DAYS), then the stamp. Only completed days count: today's record is never
 * read here. Returns the paisa given back.
 */
async function settleIn(tx: Tx, b: BookingRow, beforeDay: string, actorId: string | null): Promise<number> {
  let amount = 0
  if (!b.house) {
    const rows = await tx.sponsoredBookingDay.findMany({ where: { bookingId: b.id, day: { lt: beforeDay } } })
    amount = hiddenDaysRefund(b, rows)
    if (amount > 0) {
      const r = await moveCredit(txDb(tx), {
        vendorId: b.vendorId, shopId: b.shopId, kind: 'SPONSORED_REFUND', amountPaisa: amount,
        refType: 'SPONSORED_DAYS', refId: b.id, actorId, note: 'Whole days the advertisement could not show because of the daily limit or the backlog',
      })
      if (!r.ok && r.reason !== 'duplicate') throw new Refusal(`The days could not be given back (${r.reason}).`)
      if (!r.ok) amount = 0
    }
  }
  await tx.sponsoredBooking.update({ where: { id: b.id }, data: { daysRefundedAt: new Date() } })
  return amount
}

export interface CancelResult { refundedPaisa: number; daysRefundedPaisa: number }

/**
 * Cancels one booking that has not ended: by its owner (`access`, promo.manage, its own vendor's
 * only) or by the admin (`adminId`, any booking). A full refund before the start, the unused whole
 * days (after today) once it runs, nothing on its last day (not an error). The days before today
 * that the platform's brakes hid are given back in the same transaction.
 */
export async function cancelBooking(
  by: { access: VendorAccess } | { adminId: string },
  id: string,
  now: Date = new Date(),
): Promise<Result<CancelResult>> {
  const vendorId = 'access' in by ? by.access.vendorId : null
  if ('access' in by && (by.access.isPlatform || !by.access.can('promo.manage'))) return { ok: false, error: 'Not found', status: 404 }
  const actorId = 'access' in by ? by.access.profileId : by.adminId
  const today = nepalDayOf(now)
  try {
    const out = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<Record<string, unknown>[]>`
        UPDATE sponsored_bookings SET status = 'CANCELLED', cancelled_at = ${now}
         WHERE id = ${id} AND status = 'BOOKED' AND end_day >= ${today}
           AND (${vendorId}::text IS NULL OR vendor_id = ${vendorId})
        RETURNING *`
      if (!rows.length) {
        const found = await tx.sponsoredBooking.findFirst({ where: { id, ...(vendorId ? { vendorId } : {}) }, select: { status: true } })
        if (!found) throw new Refusal('Not found', 404)
        throw new Refusal(found.status === 'CANCELLED' ? 'This booking is already cancelled.' : 'This booking has ended.')
      }
      const b = fromSql(rows[0])
      const refund = refundPaisa(b, today)
      if (refund > 0) {
        const r = await moveCredit(txDb(tx), {
          vendorId: b.vendorId, shopId: b.shopId, kind: 'SPONSORED_REFUND', amountPaisa: refund,
          refType: 'SPONSORED', refId: b.id, actorId, note: 'Advertisement cancelled: unused days',
        })
        if (!r.ok && r.reason !== 'duplicate') throw new Refusal(`The refund could not be written (${r.reason}).`)
      }
      const days = await settleIn(tx, b, today, actorId)
      return { refundedPaisa: refund, daysRefundedPaisa: days }
    }, TX_OPTIONS)
    rebuild()
    return { ok: true, data: out }
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message, status: e.status }
    throw e
  }
}

/**
 * The admin cancel of every running or future booking of a product, a shop or a vendor that can
 * never show again (a removed shop, a banned shop, a suspended or banned vendor), each with its
 * unused whole days refunded. One failure does not stop the others. Never throws.
 */
export async function cancelBookingsFor(
  target: { productId?: string; shopId?: string; vendorId?: string },
  adminId: string,
  now: Date = new Date(),
): Promise<{ cancelled: number; left: number }> {
  if (!target.productId && !target.shopId && !target.vendorId) return { cancelled: 0, left: 0 }
  try {
    const rows = await prisma.sponsoredBooking.findMany({
      where: {
        status: 'BOOKED', endDay: { gte: nepalDayOf(now) },
        ...(target.productId ? { productId: target.productId } : {}),
        ...(target.shopId ? { shopId: target.shopId } : {}),
        ...(target.vendorId ? { vendorId: target.vendorId } : {}),
      },
      select: { id: true },
    })
    let cancelled = 0
    for (const { id } of rows) {
      const r = await cancelBooking({ adminId }, id, now).catch(e => { console.error('[sponsored] cancel failed:', e); return null })
      if (r?.ok) cancelled++
    }
    return { cancelled, left: rows.length - cancelled }
  } catch (e) {
    console.error('[sponsored] cancelBookingsFor failed:', e)
    return { cancelled: 0, left: 0 }
  }
}

/**
 * When a booking has ended (or is cancelled) and its days are not settled: one SPONSORED_REFUND of
 * the whole days the platform's brakes hid it, refType SPONSORED_DAYS, then daysRefundedAt. A
 * repeat, or two at once, changes nothing twice (the row is locked and re-checked).
 */
export async function settleHiddenDays(bookingId: string, now: Date = new Date()): Promise<number | null> {
  const today = nepalDayOf(now)
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<Record<string, unknown>[]>`
      SELECT * FROM sponsored_bookings
       WHERE id = ${bookingId} AND days_refunded_at IS NULL
         AND ((status = 'BOOKED' AND end_day < ${today}) OR status = 'CANCELLED')
       FOR UPDATE`
    if (!rows.length) return null
    const b = fromSql(rows[0])
    // A cancelled booking: only the days before the day it was cancelled were whole days.
    const before = b.status === 'CANCELLED' && b.cancelledAt ? nepalDayOf(b.cancelledAt) : today
    return settleIn(tx, b, before, null)
  }, TX_OPTIONS)
}

/** BOOKED bookings that have not ended, or whose days are not settled yet: a refund may still come. */
export async function unsettledBookings(vendorId: string, now: Date = new Date()): Promise<number> {
  return prisma.sponsoredBooking.count({
    where: { vendorId, house: false, OR: [{ status: 'BOOKED', endDay: { gte: nepalDayOf(now) } }, { daysRefundedAt: null }] },
  })
}

// ── Showing (Task 31) ────────────────────────────────────────────────────────

async function runningOf(slotKey: SlotKey, today: string) {
  return prisma.sponsoredBooking.findMany({
    where: { slotKey, status: 'BOOKED', startDay: { lte: today }, endDay: { gte: today } },
    select: { id: true, productId: true, shopId: true, categoryId: true },
  })
}

/**
 * The running bookings of a slot that may be shown right now, as { bookingId, productId?, shopId? }.
 * A product must pass the list's own conditions (sponsoredMatches: its shop open, active, not
 * blocked, in stock, the page's filters and category, or the search's own match set); a shop must
 * be open. Only with the marketplace on. Nothing (and nothing more read) when no booking runs; a
 * read that fails gives nothing, never an error to the page.
 */
export async function sponsoredCandidates(
  slotKey: SlotKey,
  opts: { filters?: ListingFilters; search?: string; now: Date; scope: ShopScope },
): Promise<{ bookingId: string; productId: string | null; shopId: string }[]> {
  const { scope, now } = opts
  if (!scope.marketplace) return []
  try {
    const bookings = await runningOf(slotKey, nepalDayOf(now))
    if (bookings.length === 0) return []
    if (SLOTS[slotKey].target === 'shop') {
      return bookings.filter(b => scope.listShopIds.includes(b.shopId)).map(b => ({ bookingId: b.id, productId: null, shopId: b.shopId }))
    }
    let matchIds: string[] | undefined
    if (opts.search) {
      matchIds = (await searchMatches(opts.search, { shopIds: scope.listShopIds, noShop: scope.noShop.listable })).map(m => m.id)
      if (matchIds.length === 0) return []
    }
    const ids = [...new Set(bookings.map(b => b.productId).filter((id): id is string => Boolean(id)))]
    const passed = await sponsoredMatches(ids, opts.filters ?? {}, { scope, now, matchIds })
    const category = new Map(passed.map(p => [p.id, p.category_id]))
    return bookings
      .filter(b => b.productId && category.has(b.productId)
        // A category booking shows only in the category it was bought for.
        && (slotKey !== 'CATEGORY_PRODUCT' || b.categoryId === category.get(b.productId)))
      .map(b => ({ bookingId: b.id, productId: b.productId, shopId: b.shopId }))
  } catch (e) {
    console.error('[sponsored] candidates failed:', e)
    return []
  }
}

/** The candidates whose turn it is, at most one per position, in position order. */
export async function sponsoredTurn(
  slotKey: SlotKey,
  opts: { filters?: ListingFilters; search?: string; now: Date; scope: ShopScope },
): Promise<{ bookingId: string; productId: string | null; shopId: string }[]> {
  const candidates = await sponsoredCandidates(slotKey, opts)
  return candidates.length ? takeTurns(candidates, SLOTS[slotKey].positions, opts.now) : []
}

/**
 * Which slot a ranked list's first page takes, or null: a search (SEARCH_PRODUCT, the category
 * then narrowing it) or a category (CATEGORY_PRODUCT). Never a featured or flash list.
 */
export function listSlot(f: { category?: string; search?: string; featured?: boolean; flash?: boolean; page: number }): SlotKey | null {
  if (f.page !== 1 || f.featured || f.flash) return null
  if (f.search) return 'SEARCH_PRODUCT'
  if (f.category) return 'CATEGORY_PRODUCT'
  return null
}

// ── The tick's record ────────────────────────────────────────────────────────

/** Whether the shop would be open if its daily count and its backlog were not counted. */
function openButForBrakes(scope: ShopScope, shopId: string | null, now: Date): boolean {
  if (!shopId) return false
  const facts = scope.facts[shopId]
  if (!facts) return false
  const state = shopState({ ...facts, ordersToday: 0, backlogFull: false }, scope.marketplace, now, scope.checkout).state
  return state === 'open'
}

export interface SponsoredTickResult { recorded: number; settled: number; refundedPaisa: number; rebuild: boolean }

/**
 * One tick: today's row of every running booking (ticks + 1; shown + 1 when it is a candidate
 * now; else platform-hidden + 1 when the only thing keeping it out is the shop's daily limit or a
 * full backlog), then the days of every ended, unsettled booking. `rebuild` asks the tick to
 * rebuild the storefront: the first run of a Nepal day (bookings start and end at its boundary),
 * and every new hour while some slot has more candidates than positions (the turn changes).
 */
export async function recordSponsoredTick(now: Date, previousTickAt: string | null): Promise<SponsoredTickResult> {
  const out: SponsoredTickResult = { recorded: 0, settled: 0, refundedPaisa: 0, rebuild: false }
  const today = nepalDayOf(now)
  const prev = previousTickAt ? new Date(previousTickAt) : null
  const prevOk = prev && !Number.isNaN(prev.getTime())
  if (!prevOk || nepalDayOf(prev) !== today) out.rebuild = true
  const newHour = !prevOk || Math.floor(prev.getTime() / 3_600_000) !== Math.floor(now.getTime() / 3_600_000)

  const running = await prisma.sponsoredBooking.findMany({
    where: { status: 'BOOKED', startDay: { lte: today }, endDay: { gte: today } },
    select: { id: true, slotKey: true, productId: true, shopId: true },
  })
  if (running.length) {
    const scope = await loadShopScope()
    const productIds = [...new Set(running.map(b => b.productId).filter((id): id is string => Boolean(id)))]
    // A blocked product is not read: it cannot show, and that is never the platform's brake.
    const products = productIds.length ? await prisma.product.findMany({
      where: { id: { in: productIds }, blockedAt: null, reviewState: null },
      select: { id: true, shopId: true, isActive: true, stock: true, trackInventory: true },
    }) : []
    const byId = new Map(products.map(p => [p.id, p]))
    const shownPerSlot = new Map<string, number>()
    for (const b of running) {
      let verdict: { shown: boolean; platform: boolean }
      if (b.productId) {
        const p = byId.get(b.productId)
        verdict = tickOutcome({
          marketplace: scope.marketplace,
          blocked: !p,
          ready: Boolean(p && p.isActive && (!p.trackInventory || p.stock > 0)),
          open: p ? (p.shopId ? scope.listShopIds.includes(p.shopId) : scope.noShop.listable) : false,
          brakesOnly: scope.marketplace && openButForBrakes(scope, p?.shopId ?? null, now),
        })
      } else {
        verdict = tickOutcome({
          marketplace: scope.marketplace,
          blocked: false,
          ready: true,
          open: scope.listShopIds.includes(b.shopId),
          brakesOnly: scope.marketplace && openButForBrakes(scope, b.shopId, now),
        })
      }
      const { shown, platform } = verdict
      if (shown) shownPerSlot.set(b.slotKey, (shownPerSlot.get(b.slotKey) ?? 0) + 1)
      try {
        await prisma.$executeRaw`
          INSERT INTO sponsored_booking_days (booking_id, day, ticks, shown_ticks, platform_hidden_ticks)
          VALUES (${b.id}, ${today}, 1, ${shown ? 1 : 0}, ${platform ? 1 : 0})
          ON CONFLICT (booking_id, day) DO UPDATE SET
            ticks = sponsored_booking_days.ticks + 1,
            shown_ticks = sponsored_booking_days.shown_ticks + EXCLUDED.shown_ticks,
            platform_hidden_ticks = sponsored_booking_days.platform_hidden_ticks + EXCLUDED.platform_hidden_ticks`
        out.recorded++
      } catch (e) {
        console.error(`[sponsored] day record of ${b.id} failed:`, e)
      }
    }
    if (newHour && [...shownPerSlot].some(([key, n]) => isSlotKey(key) && n > SLOTS[key].positions.length)) out.rebuild = true
  }

  const ended = await prisma.sponsoredBooking.findMany({
    where: { daysRefundedAt: null, OR: [{ status: 'BOOKED', endDay: { lt: today } }, { status: 'CANCELLED' }] },
    select: { id: true },
  })
  for (const { id } of ended) {
    try {
      const amount = await settleHiddenDays(id, now)
      if (amount !== null) { out.settled++; out.refundedPaisa += amount }
    } catch (e) {
      console.error(`[sponsored] settling ${id} failed:`, e)
    }
  }
  return out
}

/**
 * The Promote routes' gate: an active vendor's member; the platform vendor has no Promote page at
 * all (404 for every member alike, before the ability, as the credit routes do); then promo.manage
 * (owners only: 403 for a manager or a packer).
 */
export async function requirePromote(): Promise<{ access: VendorAccess } | { error: Response }> {
  const gate = await requireVendor()
  if ('error' in gate) return gate
  if (gate.access.isPlatform) return { error: notFound() }
  if (!gate.access.can('promo.manage')) return { error: forbidden() }
  return { access: gate.access }
}

// ── The vendor's Promote page ────────────────────────────────────────────────

export interface PromoteBooking {
  id: string; slotKey: SlotKey; place: string; target: string; startDay: string; endDay: string; days: number; pricePaisa: number
  status: 'upcoming' | 'running' | 'ended' | 'cancelled'; hours: string; why: string | null; refundNowPaisa: number
  daysRefunded: boolean
}

export interface PromotePage {
  slots: SlotView[]
  shops: { id: string; name: string; dailyOrderLimit: number | null }[]
  bookings: PromoteBooking[]
  today: string
  availablePaisa: number
  warnPaisa: number
  withdrawalNote: string
}

/** Why a running booking cannot show right now, in the vendor's words, or null. */
function whyNot(scope: ShopScope, now: Date, shopId: string, p: { isActive: boolean; stock: number; trackInventory: boolean } | null | undefined, product: boolean): string | null {
  if (!scope.marketplace) return "Sellers' shops are not shown on the website right now: a whole day like this is given back"
  if (product && (!p || !p.isActive)) return 'The product is not on the website'
  if (product && p && p.trackInventory && p.stock <= 0) return 'Sold out'
  if (scope.listShopIds.includes(shopId)) return null
  const reason = scope.closed[shopId]
  const facts = scope.facts[shopId]
  if (reason === 'limit' || (reason === 'busy' && facts && facts.creditShort !== true && facts.backlogFull === true)) {
    return 'Your shop reached its daily order limit: a whole day like this is given back'
  }
  void now
  return 'Your shop is not taking orders'
}

export async function promotePage(access: VendorAccess, now: Date = new Date()): Promise<PromotePage | null> {
  if (access.isPlatform || !access.can('promo.manage')) return null
  const today = nepalDayOf(now)
  const [slots, shops, rows, settings, account, scope] = await Promise.all([
    listSlots(),
    prisma.shop.findMany({ where: { id: { in: access.shopIds }, vendorId: access.vendorId }, select: { id: true, name: true, dailyOrderLimit: true }, orderBy: { name: 'asc' } }),
    prisma.sponsoredBooking.findMany({ where: { vendorId: access.vendorId }, select: { ...BOOKING_SELECT, dayRows: true }, orderBy: { createdAt: 'desc' }, take: 100 }),
    getSellingSettings(),
    prisma.vendorCreditAccount.findUnique({ where: { vendorId: access.vendorId }, select: { balancePaisa: true, heldPaisa: true } }),
    getShopScope(),
  ])
  const productIds = [...new Set(rows.map(r => r.productId).filter((id): id is string => Boolean(id)))]
  const shopNames = new Map((await prisma.shop.findMany({ where: { id: { in: [...new Set(rows.map(r => r.shopId))] }, vendorId: access.vendorId }, select: { id: true, name: true } })).map(s => [s.id, s.name]))
  const products = productIds.length ? await prisma.product.findMany({
    where: { id: { in: productIds }, shopId: { in: [...shopNames.keys()] }, blockedAt: null, reviewState: null },
    select: { id: true, name: true, isActive: true, stock: true, trackInventory: true },
  }) : []
  const byId = new Map(products.map(p => [p.id, p]))
  const bookings: PromoteBooking[] = rows.filter(r => isSlotKey(r.slotKey)).map(r => {
    const slotKey = r.slotKey as SlotKey
    const status = r.status === 'CANCELLED' ? 'cancelled' : r.endDay < today ? 'ended' : r.startDay > today ? 'upcoming' : 'running'
    const p = r.productId ? byId.get(r.productId) : null
    const target = r.productId ? (p?.name ?? 'A product no longer on the website') : (shopNames.get(r.shopId) ?? 'Your shop')
    return {
      id: r.id, slotKey, place: SLOT_PLACE[slotKey], target, startDay: r.startDay, endDay: r.endDay, days: r.days, pricePaisa: r.pricePaisa,
      status, hours: hoursShown(r.dayRows, TICKS_PER_HOUR),
      why: status === 'running' ? whyNot(scope, now, r.shopId, p, Boolean(r.productId)) : null,
      refundNowPaisa: status === 'running' || status === 'upcoming' ? refundPaisa(r, today) : 0,
      daysRefunded: r.daysRefundedAt !== null && r.dayRows.some(d => dayOutcome(d) === 'platform-hidden'),
    }
  })
  return {
    slots: slots.filter(s => s.onSale), shops, bookings, today,
    availablePaisa: account ? account.balancePaisa - account.heldPaisa : 0,
    warnPaisa: settings.warnRs * 100,
    withdrawalNote: 'Unused credit cannot be asked back while an advertisement is booked.',
  }
}

/** The owner's own active products whose name matches, for the Buy dialog (at most 20). */
export async function promoteProducts(access: VendorAccess, q: string): Promise<{ id: string; name: string; shopId: string; categoryName: string | null }[] | null> {
  if (access.isPlatform || !access.can('promo.manage')) return null
  const own = access.shopIds.filter(id => !access.bannedShopIds.includes(id))
  const words = q.trim().slice(0, 80)
  const rows = await prisma.product.findMany({
    where: { shopId: { in: own }, isActive: true, blockedAt: null, reviewState: null, ...(words ? { name: { contains: words, mode: 'insensitive' as const } } : {}) },
    select: { id: true, name: true, shopId: true, category: { select: { name: true } } },
    orderBy: { name: 'asc' },
    take: 20,
  })
  return rows.map(r => ({ id: r.id, name: r.name, shopId: r.shopId as string, categoryName: r.category?.name ?? null }))
}

// ── The admin's page ─────────────────────────────────────────────────────────

export interface AdminBooking {
  id: string; slotKey: string; vendorName: string; shopName: string; target: string; startDay: string; endDay: string
  days: number; pricePaisa: number; status: string; house: boolean; hours: string; refundNowPaisa: number; ended: boolean
  dayRows: { day: string; ticks: number; shownTicks: number; platformHiddenTicks: number; outcome: string }[]
  daysRefundedAt: Date | null
}

export async function adminSponsored(now: Date = new Date()): Promise<{ slots: SlotView[]; bookings: AdminBooking[]; today: string }> {
  const today = nepalDayOf(now)
  const [slots, rows] = await Promise.all([
    listSlots(),
    prisma.sponsoredBooking.findMany({ select: { ...BOOKING_SELECT, dayRows: { orderBy: { day: 'asc' } } }, orderBy: { createdAt: 'desc' }, take: 200 }),
  ])
  const [vendors, shops, products] = await Promise.all([
    prisma.vendor.findMany({ where: { id: { in: [...new Set(rows.map(r => r.vendorId))] } }, select: { id: true, name: true } }),
    prisma.shop.findMany({ where: { id: { in: [...new Set(rows.map(r => r.shopId))] } }, select: { id: true, name: true } }),
    // The admin sees a blocked product's booking by name too.
    prisma.product.findMany({ where: { id: { in: [...new Set(rows.map(r => r.productId).filter((id): id is string => Boolean(id)))] }, blockedAt: null, reviewState: null }, select: { id: true, name: true } }),
  ])
  const v = new Map(vendors.map(x => [x.id, x.name]))
  const s = new Map(shops.map(x => [x.id, x.name]))
  const p = new Map(products.map(x => [x.id, x.name]))
  return {
    slots, today,
    bookings: rows.map(r => ({
      id: r.id, slotKey: r.slotKey, vendorName: v.get(r.vendorId) ?? r.vendorId, shopName: s.get(r.shopId) ?? r.shopId,
      target: r.productId ? (p.get(r.productId) ?? `Product ${r.productId}`) : (s.get(r.shopId) ?? 'Shop'),
      startDay: r.startDay, endDay: r.endDay, days: r.days, pricePaisa: r.pricePaisa, status: r.status, house: r.house,
      hours: hoursShown(r.dayRows, TICKS_PER_HOUR), ended: r.endDay < today,
      refundNowPaisa: r.status === 'BOOKED' && r.endDay >= today ? refundPaisa(r, today) : 0,
      dayRows: r.dayRows.map(d => ({ day: d.day, ticks: d.ticks, shownTicks: d.shownTicks, platformHiddenTicks: d.platformHiddenTicks, outcome: dayOutcome(d) })),
      daysRefundedAt: r.daysRefundedAt,
    })),
  }
}

export { isDay }
