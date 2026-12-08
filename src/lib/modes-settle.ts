import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { parseMaintenance } from '@/lib/site-settings-shared'
import { siteBoundaries, latestBoundary, nepalDayOf, addDays } from '@/lib/site-mode'
import { shopBoundaries } from '@/lib/catalog/shop-state'
import { holidayCutoffs } from '@/lib/catalog/holiday-cutoff'
import { settleDecision, boundariesFresh } from '@/lib/modes-clock'

// Cached storefront pages catch up when a mode starts or ends, without a cron. The gates
// themselves (checkout, POST /api/orders, store-config) read the settings on every request and
// are exact; this only makes the cached pages follow.
//
// The marker is the boundary this process last rebuilt for. It starts empty, so the first call
// after a restart that finds a past boundary rebuilds once, which is harmless. Nothing is written
// to the database.
let marker: number | null = null

// The boundaries as last read, kept for BOUNDARY_CACHE_MS: the four busy routes call this on
// every request, and the times change only when an admin saves. A boundary saved less than that
// long before it falls is seen that much late at most; the gates themselves are never late.
let cached: { at: number; times: Date[] } | null = null

/** Forget the boundaries read so far: call after the store status is saved (this process only). */
export function forgetModeBoundaries(): void {
  cached = null
}

interface ShopModeRow {
  holiday_start: string | null
  holiday_end: string | null
  maintenance_since: Date | null
  maintenance_until: Date | null
  maintenance_by: 'VENDOR' | 'ADMIN' | null
  selling: boolean
}

async function readBoundaries(now: Date): Promise<Date[]> {
  if (cached && boundariesFresh(cached.at, now.getTime())) return cached.times
  const row = await prisma.appSetting.findUnique({ where: { key: 'MAINTENANCE_JSON' } })
  const times = siteBoundaries(parseMaintenance(row?.value))
  // The shops whose holiday has not been over for a day, or whose maintenance ended within the
  // 72 hours it can last. The times are bound values, never SQL now(): the columns carry no zone.
  const since = new Date(now.getTime() - 73 * 3600e3)
  const yesterday = addDays(nepalDayOf(now), -1)
  const shops = await prisma.$queryRaw<ShopModeRow[]>`
    SELECT holiday_start, holiday_end, maintenance_since, maintenance_until, maintenance_by,
           (selling_since IS NOT NULL) AS selling
      FROM shops
     WHERE holiday_end >= ${yesterday} OR maintenance_until > ${since}
  `
  // A selling shop stops taking new orders before its holiday: that moment is a boundary too.
  const ahead = shops.filter(s => s.selling === true && s.holiday_start !== null && s.holiday_start > nepalDayOf(now))
  const cutoffs = ahead.length > 0 ? await holidayCutoffs(ahead.map(s => s.holiday_start as string)) : null
  for (const s of shops) {
    times.push(...shopBoundaries({
      holidayStart: s.holiday_start,
      holidayEnd: s.holiday_end,
      holidayCutoff: s.selling === true && s.holiday_start ? cutoffs?.get(s.holiday_start) ?? null : null,
      maintenanceSince: s.maintenance_since,
      maintenanceUntil: s.maintenance_until,
      maintenanceBy: s.maintenance_by,
    }))
  }
  cached = { at: now.getTime(), times }
  return times
}

/**
 * If a boundary (a start or end of site maintenance or of the site holiday, the holiday's
 * announcement, a shop holiday's start, end or order cutoff, or the end of a vendor's maintenance)
 * has passed since the last rebuild, mark the whole storefront for rebuilding.
 * Call it from a Route Handler, never while rendering. It never throws: a settle must not fail
 * the request that carried it.
 */
export async function settleModeBoundaries(now: Date): Promise<{ revalidated: boolean }> {
  try {
    const times = await readBoundaries(now)
    const decision = settleDecision(latestBoundary(times, now), marker)
    if (!decision.revalidate) return { revalidated: false }
    revalidatePath('/', 'layout')
    marker = decision.marker
    return { revalidated: true }
  } catch (err) {
    console.error('[modes] settle failed', err)
    return { revalidated: false }
  }
}
