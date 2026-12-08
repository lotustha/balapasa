import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { parseMaintenance } from '@/lib/site-settings-shared'
import { siteBoundaries, latestBoundary } from '@/lib/site-mode'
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

async function readBoundaries(now: Date): Promise<Date[]> {
  if (cached && boundariesFresh(cached.at, now.getTime())) return cached.times
  const row = await prisma.appSetting.findUnique({ where: { key: 'MAINTENANCE_JSON' } })
  // Shop holidays and shop maintenance add their boundaries here (shopBoundaries).
  const times = siteBoundaries(parseMaintenance(row?.value))
  cached = { at: now.getTime(), times }
  return times
}

/**
 * If a boundary (a start or end of site maintenance or of the site holiday, or the holiday's
 * announcement) has passed since the last rebuild, mark the whole storefront for rebuilding.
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
