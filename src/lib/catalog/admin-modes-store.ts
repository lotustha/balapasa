import 'server-only'
import { prisma } from '@/lib/prisma'
import { CHECKOUT_KEY, LIVE_KEY, shopMode } from '@/lib/catalog/shop-state'
import { nepalDayOf } from '@/lib/site-mode'
import { holidayCutoffs } from '@/lib/catalog/holiday-cutoff'
import { closedSince, endHoliday, maintenanceHoursUsed, type MaintenanceRun } from '@/lib/catalog/shop-modes'
import { NOT_HELD, NO_HOLIDAY, NO_VENDOR_MAINTENANCE, parseModeAction } from '@/lib/catalog/admin-modes'

// The platform admin's writes to a shop's mode: an admin hold (closed until the admin reopens
// it, with a note the seller reads), and ending a seller's holiday or maintenance. The rules are
// in admin-modes.ts and shop-modes.ts. The caller is an ADMIN route and rebuilds the storefront
// after a write.

export type AdminModeResult = { ok: true; action: 'hold' | 'release' | 'end-holiday' | 'end-maintenance' } | { ok: false; status: 400 | 404 | 409; error: string }

const DAY_MS = 86_400_000

/** Applies one action to one shop. Each is one transaction. */
export async function applyShopMode(shopId: string, raw: unknown, adminId: string, now: Date): Promise<AdminModeResult> {
  const [shop, live] = await Promise.all([
    prisma.shop.findFirst({
      where: { id: shopId, status: { not: 'ARCHIVED' } },
      select: { id: true, name: true, holidayStart: true, holidayEnd: true, maintenanceBy: true, sellingSince: true, vendor: { select: { isPlatform: true } } },
    }),
    prisma.appSetting.findUnique({ where: { key: LIVE_KEY }, select: { value: true } }),
  ])
  if (!shop) return { ok: false, status: 404, error: 'Shop not found' }
  const parsed = parseModeAction(raw, { isPlatform: shop.vendor.isPlatform, listingsLive: live?.value === 'true', shopName: shop.name })
  if ('error' in parsed) return { ok: false, status: parsed.status, error: parsed.error }

  // A holiday ahead that has already closed a selling shop (its order cutoff passed): ending it counts the days closed, as for the seller.
  let since: Date | null = null
  if (parsed.action === 'end-holiday' && shop.holidayStart && shop.holidayStart > nepalDayOf(now) && shop.sellingSince) {
    const [switches, cutoffs, row] = await Promise.all([
      prisma.appSetting.findMany({ where: { key: { in: [LIVE_KEY, CHECKOUT_KEY] } }, select: { value: true } }),
      holidayCutoffs([shop.holidayStart]),
      prisma.shopHoliday.findFirst({ where: { shopId, startDay: shop.holidayStart, cancelledAt: null, endedBy: null }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    ])
    if (switches.filter(r => r.value === 'true').length === 2) since = closedSince(cutoffs.get(shop.holidayStart) ?? null, row?.createdAt ?? null, now)
  }

  return prisma.$transaction(async (tx): Promise<AdminModeResult> => {
    // A run of maintenance still open is closed by whichever came first: its own end, or this.
    const closeOpen = async (setBy: 'VENDOR' | 'ADMIN') => {
      const open = await tx.shopMaintenance.findMany({ where: { shopId, setBy, endedAt: null }, select: { id: true, until: true } })
      for (const run of open) {
        const expired = run.until !== null && run.until.getTime() <= now.getTime()
        await tx.shopMaintenance.update({ where: { id: run.id }, data: expired ? { endedAt: run.until, endedBy: 'EXPIRED' } : { endedAt: now, endedBy: 'ADMIN' } })
      }
    }

    if (parsed.action === 'hold') {
      const already = shop.maintenanceBy === 'ADMIN'
      await tx.shop.updateMany({
        where: { id: shopId },
        data: already
          ? { maintenanceNote: parsed.note }
          : { maintenanceBy: 'ADMIN', maintenanceSince: now, maintenanceUntil: null, maintenanceNote: parsed.note },
      })
      if (!already) {
        await closeOpen('VENDOR')
        await tx.shopMaintenance.create({ data: { shopId, startedAt: now, setBy: 'ADMIN', profileId: adminId } })
      }
      return { ok: true, action: 'hold' }
    }

    if (parsed.action === 'release') {
      const { count } = await tx.shop.updateMany({
        where: { id: shopId, maintenanceBy: 'ADMIN' },
        data: { maintenanceBy: null, maintenanceSince: null, maintenanceUntil: null, maintenanceNote: null },
      })
      if (count === 0) return { ok: false, status: 409, error: NOT_HELD }
      await closeOpen('ADMIN')
      return { ok: true, action: 'release' }
    }

    if (parsed.action === 'end-maintenance') {
      // Only a seller's own maintenance: a hold is lifted with "release".
      const { count } = await tx.shop.updateMany({
        where: { id: shopId, maintenanceBy: 'VENDOR' },
        data: { maintenanceBy: null, maintenanceSince: null, maintenanceUntil: null, maintenanceNote: null },
      })
      if (count === 0) return { ok: false, status: 409, error: NO_VENDOR_MAINTENANCE }
      await closeOpen('VENDOR')
      return { ok: true, action: 'end-maintenance' }
    }

    const start = shop.holidayStart
    if (!start || !shop.holidayEnd) return { ok: false, status: 409, error: NO_HOLIDAY }
    // Before its first day it is removed; from then on it ends today and its days are counted.
    const ended = endHoliday({ holidayStart: start, holidayEnd: shop.holidayEnd, holidayClosedSince: since }, now)
    const { count } = await tx.shop.updateMany({ where: { id: shopId, holidayStart: start }, data: { holidayStart: null, holidayEnd: null } })
    if (count === 0) return { ok: false, status: 409, error: NO_HOLIDAY }
    await tx.shopHoliday.updateMany({
      where: { shopId, startDay: start, cancelledAt: null, endedBy: null },
      data: ended.history.cancel
        ? { cancelledAt: now, endedBy: 'ADMIN' }
        : { ...(ended.history.startDay ? { startDay: ended.history.startDay } : {}), endDay: ended.history.endDay, endedBy: 'ADMIN' },
    })
    return { ok: true, action: 'end-holiday' }
  })
}

export interface AdminShopMode {
  mode: 'maintenance' | 'holiday' | null
  adminHold: boolean
  note: string | null
  holiday: { start: string; end: string } | null
  /** The holiday has begun (it may be under a hold). */
  holidayRunning: boolean
  maintenanceSince: string | null
  maintenanceUntil: string | null
  /** The seller's own maintenance hours in the last 7 days (an admin hold uses none). */
  hoursUsed: number
  holidays: { startDay: string; endDay: string; cancelled: boolean; setBy: string; endedBy: string | null }[]
  maintenances: { startedAt: string; endedAt: string | null; until: string | null; setBy: string; endedBy: string | null }[]
}

/** Each shop's mode and history for the admin's vendor page: the last 5 holidays, the last 10 runs of maintenance. */
export async function adminShopModes(shopIds: string[], now: Date): Promise<Record<string, AdminShopMode>> {
  if (shopIds.length === 0) return {}
  const [shops, holidays, runs] = await Promise.all([
    prisma.shop.findMany({
      where: { id: { in: shopIds } },
      select: { id: true, holidayStart: true, holidayEnd: true, maintenanceSince: true, maintenanceUntil: true, maintenanceBy: true, maintenanceNote: true },
    }),
    prisma.shopHoliday.findMany({ where: { shopId: { in: shopIds } }, orderBy: { createdAt: 'desc' }, take: 5 * shopIds.length + 50 }),
    prisma.shopMaintenance.findMany({ where: { shopId: { in: shopIds } }, orderBy: { startedAt: 'desc' }, take: 10 * shopIds.length + 100 }),
  ])
  const out: Record<string, AdminShopMode> = {}
  const today = nepalDayOf(now)
  for (const s of shops) {
    const by = s.maintenanceBy === 'ADMIN' || s.maintenanceBy === 'VENDOR' ? s.maintenanceBy : null
    const m = shopMode({ holidayStart: s.holidayStart, holidayEnd: s.holidayEnd, maintenanceSince: s.maintenanceSince, maintenanceUntil: s.maintenanceUntil, maintenanceBy: by }, now)
    const mine = runs.filter(r => r.shopId === s.id)
    const recent: MaintenanceRun[] = mine
      .filter(r => r.endedAt === null || r.endedAt.getTime() >= now.getTime() - 8 * DAY_MS)
      .map(r => ({
        startedAt: r.startedAt, endedAt: r.endedAt, until: r.until,
        setBy: r.setBy === 'ADMIN' ? 'ADMIN' : 'VENDOR',
        endedBy: r.endedBy === 'VENDOR' || r.endedBy === 'ADMIN' || r.endedBy === 'EXPIRED' ? r.endedBy : null,
      }))
    out[s.id] = {
      mode: m.mode,
      adminHold: m.adminHold,
      note: m.adminHold ? s.maintenanceNote : null,
      // Under a hold too: a holiday that is running or ahead is still there when the shop is reopened.
      holiday: s.holidayStart && s.holidayEnd && s.holidayEnd >= today ? { start: s.holidayStart, end: s.holidayEnd } : null,
      holidayRunning: !!s.holidayStart && !!s.holidayEnd && s.holidayStart <= today && today <= s.holidayEnd,
      maintenanceSince: m.mode === 'maintenance' && s.maintenanceSince ? s.maintenanceSince.toISOString() : null,
      maintenanceUntil: m.mode === 'maintenance' && !m.adminHold && s.maintenanceUntil ? s.maintenanceUntil.toISOString() : null,
      hoursUsed: Math.round(maintenanceHoursUsed(recent, now)),
      holidays: holidays.filter(h => h.shopId === s.id).slice(0, 5).map(h => ({ startDay: h.startDay, endDay: h.endDay, cancelled: h.cancelledAt !== null, setBy: h.setBy, endedBy: h.endedBy })),
      maintenances: mine.slice(0, 10).map(r => ({ startedAt: r.startedAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null, until: r.until?.toISOString() ?? null, setBy: r.setBy, endedBy: r.endedBy })),
    }
  }
  return out
}
