// A vendor's Store status for one shop: its holiday and its maintenance. The rules (what is in
// effect, the limits) are in src/lib/catalog/shop-state.ts and shop-modes.ts; this file reads the
// rows and writes. `access` first, as every vendor query.
//
// The guard, in this order, in every function:
//   1. "not found" unless the shop is one of the caller's (access.shopIds): an ability that is
//      vendor-wide ignores the shop id, so asking it first would let another vendor's owner pass;
//   2. "forbidden" unless the caller holds the ability;
//   3. every read and write names the vendor in its WHERE.
// While Bala Pasa holds the shop closed, nothing here may change its mode: each write carries the
// hold in its own WHERE (NOT_HELD), so a request racing the admin's hold can neither clear it nor
// turn it into a vendor's maintenance. No write here rebuilds the storefront: the order gate, the
// store page, the state route and the cart read the row on every request.
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { CHECKOUT_KEY, LIVE_KEY, shopMode } from '@/lib/catalog/shop-state'
import {
  HOLD_REFUSAL, HOLIDAY_REFUSALS, HOLIDAY_YEAR_MAX_DAYS, PLATFORM_LISTINGS_OFF, type MaintenanceRun,
  closedSince, endHoliday, givingUpCost, heldDays, holidayStartRefusal, maintenanceHoursLeft, orderCutoff, validateHoliday, validateMaintenanceOn,
} from '@/lib/catalog/shop-modes'
import { holidayCutoffs } from '@/lib/catalog/holiday-cutoff'
import { SHOP_BANNED_VENDOR } from '@/lib/catalog/blacklist'
import { nepalDayOf } from '@/lib/site-mode'
import { getSellingSettings, getWorkingHolidays } from '@/lib/vendor-orders/settings'
import { addWorkingDays } from '../../../scripts/vendor/working-time.mjs'

export type ModeResult = { ok: true } | { ok: false; status: 400 | 403 | 404 | 409; error: string }

const NOT_FOUND: ModeResult = { ok: false, status: 404, error: 'Not found' }
const FORBIDDEN: ModeResult = { ok: false, status: 403, error: 'Forbidden' }
const HELD: ModeResult = { ok: false, status: 403, error: HOLD_REFUSAL }
const BANNED: ModeResult = { ok: false, status: 403, error: SHOP_BANNED_VENDOR }
const CHANGED: ModeResult = { ok: false, status: 409, error: 'Your holiday was changed a moment ago. Check it and try again.' }
const LISTINGS_OFF: ModeResult = { ok: false, status: 409, error: PLATFORM_LISTINGS_OFF }

/**
 * In the write that switches maintenance on: only a shop with none, or with a vendor's own that
 * has run out. Two requests at once cannot both pass, so only one run is ever opened.
 */
const notOn = (now: Date): Prisma.ShopWhereInput[] => [{ maintenanceSince: null }, { maintenanceBy: 'VENDOR', maintenanceUntil: { lte: now } }]

/** In every vendor write to the mode columns: not while Bala Pasa holds the shop closed. */
const NOT_HELD: Prisma.ShopWhereInput = { OR: [{ maintenanceBy: null }, { maintenanceBy: { not: 'ADMIN' } }] }

const modeSelect = {
  id: true, name: true, sellingSince: true,
  holidayStart: true, holidayEnd: true, maintenanceSince: true, maintenanceUntil: true, maintenanceBy: true, maintenanceNote: true,
} satisfies Prisma.ShopSelect
type ModeShop = Prisma.ShopGetPayload<{ select: typeof modeSelect }>

const DAY_MS = 86_400_000
const by = (v: string | null): 'VENDOR' | 'ADMIN' | null => (v === 'VENDOR' || v === 'ADMIN' ? v : null)
const factsOf = (s: ModeShop) => ({
  holidayStart: s.holidayStart, holidayEnd: s.holidayEnd,
  maintenanceSince: s.maintenanceSince, maintenanceUntil: s.maintenanceUntil, maintenanceBy: by(s.maintenanceBy),
})

async function listingsLive(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({ where: { key: LIVE_KEY }, select: { value: true } })
  return row?.value === 'true'
}

/**
 * Whether a selling shop's holiday closes it early (its order cutoff): seller listings and seller
 * checkout are both on, as the storefront's scope asks. With either off, or for a shop that does
 * not sell on the website, a holiday closes nothing before its first day.
 */
async function cutoffApplies(shop: ModeShop): Promise<boolean> {
  if (!shop.sellingSince) return false
  const rows = await prisma.appSetting.findMany({ where: { key: { in: [LIVE_KEY, CHECKOUT_KEY] } }, select: { key: true, value: true } })
  return rows.filter(r => r.value === 'true').length === 2
}

/**
 * Since when the shop's holiday ahead has kept it closed (its order cutoff has passed), or null:
 * no holiday ahead, no cutoff, or the cutoff is still to come. From then on changing or removing
 * the holiday counts the days closed.
 */
async function holidayClosedSince(shop: ModeShop, now: Date): Promise<Date | null> {
  const start = shop.holidayStart
  if (!start || start <= nepalDayOf(now) || !(await cutoffApplies(shop))) return null
  const [cutoffs, row] = await Promise.all([
    holidayCutoffs([start]),
    prisma.shopHoliday.findFirst({ where: { shopId: shop.id, startDay: start, cancelledAt: null, endedBy: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ])
  return closedSince(cutoffs.get(start) ?? null, row?.createdAt ?? null, now)
}

/** The Nepal day a holiday starting on `start` would stop a selling shop's new orders: its cutoff, never before today. */
async function closesOnOf(today: string): Promise<(start: string) => string> {
  const [selling, listed] = await Promise.all([getSellingSettings(), getWorkingHolidays()])
  const windows = { acceptHours: selling.acceptHours, handoverDays: selling.handoverDays }
  return start => { const day = nepalDayOf(orderCutoff(start, windows, listed)); return day < today ? today : day }
}

/** The caller's shop, by the vendor in the WHERE; null when it is not theirs or was removed. */
function ownShop(access: VendorAccess, shopId: string): Promise<ModeShop | null> {
  return prisma.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' } }, select: modeSelect })
}

/** The shop's maintenance runs that can still count: those of the last 8 days and any left open. */
async function recentRuns(db: Prisma.TransactionClient | typeof prisma, shopId: string, now: Date): Promise<MaintenanceRun[]> {
  const rows = await db.shopMaintenance.findMany({
    where: { shopId, OR: [{ endedAt: null }, { endedAt: { gte: new Date(now.getTime() - 8 * DAY_MS) } }] },
    select: { startedAt: true, endedAt: true, until: true, setBy: true, endedBy: true },
    orderBy: { startedAt: 'asc' },
  })
  return rows.map(r => ({
    startedAt: r.startedAt, endedAt: r.endedAt, until: r.until,
    setBy: r.setBy === 'ADMIN' ? 'ADMIN' : 'VENDOR',
    endedBy: r.endedBy === 'VENDOR' || r.endedBy === 'ADMIN' || r.endedBy === 'EXPIRED' ? r.endedBy : null,
  }))
}

/**
 * The latest hand-over deadline among the shop's website orders in progress, or null with none.
 * An order not accepted yet has no stored deadline: its latest is its accept deadline plus the
 * hand-over days, in working time.
 */
export async function latestHandOver(shopId: string): Promise<Date | null> {
  const open = await prisma.vendorOrder.findMany({
    where: { shopId, stage: { in: ['NEW', 'ACCEPTED', 'PACKED'] } },
    select: { acceptBy: true, handOverBy: true },
  })
  if (open.length === 0) return null
  const pending = open.some(o => !o.handOverBy)
  const [selling, holidays] = pending ? await Promise.all([getSellingSettings(), getWorkingHolidays()]) : [null, [] as string[]]
  let latest: Date | null = null
  for (const o of open) {
    const due = o.handOverBy ?? addWorkingDays(o.acceptBy, selling?.handoverDays ?? 0, holidays)
    if (!latest || due.getTime() > latest.getTime()) latest = due
  }
  return latest
}

export interface StoreStatus {
  /** What is in effect now (a holiday counts from its first day, not from its order cutoff). */
  mode: 'maintenance' | 'holiday' | null
  adminHold: boolean
  adminNote: string | null
  /** The holiday set, running or ahead: first and last Nepal day. */
  holiday: { start: string; end: string } | null
  holidayRunning: boolean
  /** A selling shop with a holiday ahead: when it stops taking new website orders. */
  orderCutoff: string | null
  /** A holiday stops this shop's new orders early (a selling shop, listings and checkout on). */
  cutoffApplies: boolean
  /** The cutoff has passed: the shop takes no new orders now, before its holiday. */
  closedBeforeHoliday: boolean
  /** What changing or removing the holiday now costs: held days from `from`, and the first day a new one may start. Null while it is free. */
  givingUp: { days: number; from: string; nextFrom: string } | null
  /** The latest hand-over deadline of its website orders in progress. */
  handOverBy: string | null
  maintenanceEndsAt: string | null
  maintenanceHoursLeft: number
  usedThisYear: number
  yearMax: number
  listingsLive: boolean
  isPlatform: boolean
  /** May set and end a holiday (the vendor's owner). */
  canHoliday: boolean
  /** May switch maintenance (the shop's manager or the owner). */
  canMaintenance: boolean
}

/** What the Store status card shows. Null when the shop is not the caller's. */
export async function getStoreStatus(access: VendorAccess, shopId: string, now: Date = new Date()): Promise<StoreStatus | null> {
  if (!access.shopIds.includes(shopId)) return null
  const shop = await ownShop(access, shopId)
  if (!shop) return null
  const today = nepalDayOf(now)
  const [live, holidays, runs, handOver] = await Promise.all([
    listingsLive(),
    prisma.shopHoliday.findMany({ where: { shopId, endDay: { gte: `${today.slice(0, 4)}-01-01` } }, select: { startDay: true, endDay: true, cancelledAt: true } }),
    recentRuns(prisma, shopId, now),
    latestHandOver(shopId),
  ])
  const facts = factsOf(shop)
  const mode = shopMode(facts, now)
  const holiday = shop.holidayStart && shop.holidayEnd && shop.holidayEnd >= today ? { start: shop.holidayStart, end: shop.holidayEnd } : null
  const ahead = holiday !== null && holiday.start > today
  const selling = await cutoffApplies(shop)
  const applies = ahead && selling
  const cutoff = applies ? (await holidayCutoffs([holiday.start])).get(holiday.start) ?? null : null
  const since = applies ? await holidayClosedSince(shop, now) : null
  const cost = since ? givingUpCost({ ...facts, holidayClosedSince: since }, now, await closesOnOf(today)) : null
  const banned = access.bannedShopIds.includes(shopId)
  return {
    mode: mode.mode,
    adminHold: mode.adminHold,
    adminNote: mode.adminHold ? shop.maintenanceNote : null,
    holiday,
    holidayRunning: holiday !== null && !ahead,
    orderCutoff: cutoff ? cutoff.toISOString() : null,
    cutoffApplies: selling,
    closedBeforeHoliday: since !== null && mode.mode === null,
    givingUp: cost,
    handOverBy: handOver ? handOver.toISOString() : null,
    maintenanceEndsAt: mode.mode === 'maintenance' && !mode.adminHold && shop.maintenanceUntil ? shop.maintenanceUntil.toISOString() : null,
    // To the nearest hour: a switch pressed a moment ago has not used one.
    maintenanceHoursLeft: Math.round(maintenanceHoursLeft(runs, now)),
    usedThisYear: heldDays(holidays, today.slice(0, 4), today),
    yearMax: HOLIDAY_YEAR_MAX_DAYS,
    listingsLive: live,
    isPlatform: access.isPlatform,
    canHoliday: !banned && access.can('shops.manage'),
    canMaintenance: !banned && access.can('shop.edit', shopId),
  }
}

/** The checks every write starts with; the shop when they pass. */
async function gate(access: VendorAccess, shopId: string, ability: 'shops.manage' | 'shop.edit'): Promise<ModeShop | ModeResult> {
  if (!access.shopIds.includes(shopId)) return NOT_FOUND
  if (access.bannedShopIds.includes(shopId)) return BANNED
  if (!(ability === 'shops.manage' ? access.can('shops.manage') : access.can('shop.edit', shopId))) return FORBIDDEN
  const shop = await ownShop(access, shopId)
  if (!shop) return NOT_FOUND
  // The platform's own shop while the website shows it alone: the whole store is closed instead.
  if (access.isPlatform && !(await listingsLive())) return LISTINGS_OFF
  if (shop.maintenanceBy === 'ADMIN') return HELD
  return shop
}

class Held extends Error {}
/** The shop row was not the one read: something else wrote it first. */
class Moved extends Error {}

/** Schedule a holiday, or replace one that has not begun. */
export async function saveHoliday(access: VendorAccess, shopId: string, input: unknown, profileId: string, now: Date, again = false): Promise<ModeResult> {
  const shop = await gate(access, shopId, 'shops.manage')
  if ('ok' in shop) return shop
  const [history, since, applies] = await Promise.all([
    prisma.shopHoliday.findMany({ where: { shopId }, select: { startDay: true, endDay: true, cancelledAt: true } }),
    holidayClosedSince(shop, now),
    cutoffApplies(shop),
  ])
  const today = nepalDayOf(now)
  // The day a new holiday would stop the shop's orders, so the cool-down is days the shop is really open.
  const closesOn = applies ? await closesOnOf(today) : undefined
  const current = { holidayStart: shop.holidayStart, holidayEnd: shop.holidayEnd, holidayClosedSince: since }
  const checked = validateHoliday(input, { now, current, history, closesOn })
  if ('error' in checked) return { ok: false, status: checked.error === HOLIDAY_REFUSALS.running ? 409 : 400, error: checked.error }
  // The one it replaces: free while its order cutoff is ahead, held days once the shop has been closed by it.
  const replaced = shop.holidayStart && shop.holidayStart > today ? endHoliday(current, now).history : null
  // Website orders in progress must be handed over before the holiday begins.
  const open = holidayStartRefusal(checked.start, await latestHandOver(shopId), now)
  if (open) return { ok: false, status: 409, error: open }
  try {
    await prisma.$transaction(async tx => {
      const { count } = await tx.shop.updateMany({
        // The same holiday that was read: of two saves at once only one replaces it, so its closed days are counted once.
        where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null, holidayStart: shop.holidayStart, holidayEnd: shop.holidayEnd, AND: [NOT_HELD] },
        data: { holidayStart: checked.start, holidayEnd: checked.end },
      })
      if (count === 0) throw new Moved()
      await tx.shopHoliday.updateMany({
        where: { shopId, cancelledAt: null, endedBy: null, startDay: { gt: today } },
        data: replaced && !replaced.cancel
          ? { startDay: replaced.startDay ?? shop.holidayStart ?? today, endDay: replaced.endDay, endedBy: 'VENDOR' }
          : { cancelledAt: now, endedBy: 'VENDOR' },
      })
      await tx.shopHoliday.create({ data: { shopId, startDay: checked.start, endDay: checked.end, setBy: 'VENDOR', profileId } })
    })
  } catch (err) {
    // The row changed since it was read (another save, or a hold): read it again and answer from what it is now.
    if (err instanceof Moved) return again ? CHANGED : saveHoliday(access, shopId, input, profileId, now, true)
    throw err
  }
  return { ok: true }
}

/** Remove a holiday that has not begun, or end a running one today ("I'm back"). */
export async function endHolidayNow(access: VendorAccess, shopId: string, profileId: string, now: Date): Promise<ModeResult> {
  const shop = await gate(access, shopId, 'shops.manage')
  if ('ok' in shop) return shop
  const start = shop.holidayStart
  if (!start || !shop.holidayEnd) return { ok: false, status: 409, error: HOLIDAY_REFUSALS.none }
  const ended = endHoliday({ holidayStart: start, holidayEnd: shop.holidayEnd, holidayClosedSince: await holidayClosedSince(shop, now) }, now)
  try {
    await prisma.$transaction(async tx => {
      // The same holiday that was read, and not under a hold.
      const { count } = await tx.shop.updateMany({
        where: { id: shopId, vendorId: access.vendorId, holidayStart: start, AND: [NOT_HELD] },
        data: { holidayStart: null, holidayEnd: null },
      })
      if (count === 0) throw new Held()
      await tx.shopHoliday.updateMany({
        where: { shopId, startDay: start, cancelledAt: null, endedBy: null },
        data: ended.history.cancel
          ? { cancelledAt: now, endedBy: 'VENDOR' }
          : { ...(ended.history.startDay ? { startDay: ended.history.startDay } : {}), endDay: ended.history.endDay, endedBy: 'VENDOR' },
      })
    })
  } catch (err) {
    if (err instanceof Held) return HELD
    throw err
  }
  void profileId
  return { ok: true }
}

/** Switch the vendor's maintenance on (for the hours left of 72 in 7 days) or off. */
export async function setMaintenance(access: VendorAccess, shopId: string, on: boolean, profileId: string, now: Date): Promise<ModeResult> {
  const shop = await gate(access, shopId, 'shop.edit')
  if ('ok' in shop) return shop
  try {
    return await prisma.$transaction(async (tx): Promise<ModeResult> => {
      // A run whose time ran out is closed at that time, whoever looks first.
      const open = await tx.shopMaintenance.findMany({ where: { shopId, setBy: 'VENDOR', endedAt: null }, select: { id: true, until: true } })
      for (const run of open) {
        const expired = run.until !== null && run.until.getTime() <= now.getTime()
        if (expired || !on) {
          await tx.shopMaintenance.update({
            where: { id: run.id },
            data: expired ? { endedAt: run.until, endedBy: 'EXPIRED' } : { endedAt: now, endedBy: 'VENDOR' },
          })
        }
      }
      if (!on) {
        // Only a vendor's own maintenance is cleared here: the hold is in the WHERE twice over.
        await tx.shop.updateMany({
          where: { id: shopId, vendorId: access.vendorId, maintenanceBy: 'VENDOR', AND: [NOT_HELD] },
          data: { maintenanceSince: null, maintenanceUntil: null, maintenanceBy: null, maintenanceNote: null },
        })
        const after = await tx.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: { maintenanceBy: true } })
        return after?.maintenanceBy === 'ADMIN' ? HELD : { ok: true }
      }
      const mode = shopMode(factsOf(shop), now)
      // Already on and running: nothing to do, and its hours are not started again.
      if (mode.mode === 'maintenance' && !mode.adminHold) return { ok: true }
      const checked = validateMaintenanceOn(await recentRuns(tx, shopId, now), now, { holidayInEffect: mode.mode === 'holiday' })
      if ('error' in checked) return { ok: false, status: 409, error: checked.error }
      const { count } = await tx.shop.updateMany({
        where: { id: shopId, vendorId: access.vendorId, status: { not: 'ARCHIVED' }, bannedAt: null, AND: [NOT_HELD], OR: notOn(now) },
        data: { maintenanceSince: now, maintenanceUntil: checked.until, maintenanceBy: 'VENDOR', maintenanceNote: null },
      })
      if (count === 0) {
        // Nothing changed: a hold arrived first, or another request switched it on a moment ago (then it is on, and no second run is opened).
        const after = await tx.shop.findFirst({ where: { id: shopId, vendorId: access.vendorId }, select: { maintenanceBy: true } })
        if (after?.maintenanceBy === 'VENDOR') return { ok: true }
        throw new Held()
      }
      await tx.shopMaintenance.create({ data: { shopId, startedAt: now, until: checked.until, setBy: 'VENDOR', profileId } })
      return { ok: true }
    })
  } catch (err) {
    if (err instanceof Held) return HELD
    throw err
  }
}
