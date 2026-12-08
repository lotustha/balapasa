import 'server-only'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { parseMaintenance } from '@/lib/site-settings-shared'
import { siteBoundaries, latestBoundary } from '@/lib/site-mode'
import { settleDecision } from '@/lib/modes-clock'

// Cached storefront pages catch up when a mode starts or ends, without a cron. The gates
// themselves (checkout, POST /api/orders, store-config) read the settings on every request and
// are exact; this only makes the cached pages follow.
//
// The marker is the boundary this process last rebuilt for. It starts empty, so the first call
// after a restart that finds a past boundary rebuilds once, which is harmless. Nothing is written
// to the database.
let marker: number | null = null

/**
 * If a boundary (a start or end of site maintenance or of the site holiday, or the holiday's
 * announcement) has passed since the last rebuild, mark the whole storefront for rebuilding.
 * Call it from a Route Handler, never while rendering. It never throws: a settle must not fail
 * the request that carried it.
 */
export async function settleModeBoundaries(now: Date): Promise<{ revalidated: boolean }> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: 'MAINTENANCE_JSON' } })
    // Shop holidays and shop maintenance add their boundaries here (shopBoundaries).
    const times = siteBoundaries(parseMaintenance(row?.value))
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
