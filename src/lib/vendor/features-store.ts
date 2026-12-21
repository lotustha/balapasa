// Per-shop feature switches in the database. The rules (what may be switched on, what switching
// off takes with it, what a shop can really use) are the pure functions in features.ts; this file
// only reads and writes. The vendor side may read through shopFeatures (the gate in context.ts,
// getShop in queries.ts); setShopFeature is called by admin routes alone, and no /api/vendor route
// may use it (features-source.test.mjs).
import 'server-only'
import { isTimeout } from '@/lib/vendor/price-save.mjs'
import { prisma } from '@/lib/prisma'
import { changeShopFeature, effectiveFeatures, type FeatureChangeResult, type FeatureKey } from '@/lib/vendor/features'

/** What a shop can use now, or null when there is no such shop. */
export async function shopFeatures(shopId: string): Promise<Record<FeatureKey, boolean> | null> {
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { status: true, bannedAt: true } })
  if (!shop) return null
  const rows = await prisma.shopFeature.findMany({ where: { shopId }, select: { key: true, enabled: true, pausedReason: true } })
  return effectiveFeatures(rows, shop)
}

async function namesById(ids: (string | null)[]): Promise<Map<string, string | null>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))]
  if (!wanted.length) return new Map()
  const profiles = await prisma.profile.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })
  return new Map(profiles.map(p => [p.id, p.name]))
}

/** The stored switches of a shop, as the admin screen shows them. */
export async function shopFeatureRows(shopId: string): Promise<{
  key: string; enabled: boolean; note: string | null; setBy: string | null; setByName: string | null
  setAt: Date; pausedReason: string | null
}[]> {
  const rows = await prisma.shopFeature.findMany({
    where: { shopId },
    orderBy: { key: 'asc' },
    select: { key: true, enabled: true, note: true, setBy: true, setAt: true, pausedReason: true },
  })
  const names = await namesById(rows.map(r => r.setBy))
  return rows.map(r => ({ ...r, setByName: r.setBy ? names.get(r.setBy) ?? null : null }))
}

/** The latest changes to a shop's switches, newest first. */
export async function shopFeatureHistory(shopId: string, take = 30): Promise<{
  key: string; enabled: boolean; note: string | null; actorName: string | null; createdAt: Date
}[]> {
  const rows = await prisma.shopFeatureChange.findMany({
    where: { shopId },
    orderBy: { createdAt: 'desc' },
    take,
    select: { key: true, enabled: true, note: true, actorId: true, createdAt: true },
  })
  const names = await namesById(rows.map(r => r.actorId))
  return rows.map(r => ({
    key: r.key, enabled: r.enabled, note: r.note, createdAt: r.createdAt,
    actorName: r.actorId ? names.get(r.actorId) ?? null : null,
  }))
}

const isUniqueRace = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002'
/** How long a change waits for the shop's row and its own writes before it gives up whole. */
const CHANGE_TIMEOUT_MS = 10_000
const SHOP_BUSY_WORDS = 'This shop is being saved by someone else. Try again in a moment.'

/**
 * Switch one feature on or off for a shop, with whatever that drags along (changeShopFeature in
 * features.ts holds the steps). One transaction: the shop's row is locked first, so two admins
 * changing one shop go one after the other and the second plans from what the first wrote. Every
 * planned write is upserted on (shopId, key) and leaves one change row with the same time.
 * The upsert is a single INSERT ... ON CONFLICT here, so the retry on a unique-constraint race is
 * only a backstop for an upsert Prisma does not send that way.
 */
export async function setShopFeature(
  shopId: string,
  input: { key: unknown; enabled: unknown; note?: unknown },
  actorId: string,
): Promise<FeatureChangeResult> {
  const attempt = (): Promise<FeatureChangeResult> => prisma.$transaction(tx => changeShopFeature({
    // FOR NO KEY UPDATE: holds off another change to this shop's switches (and a ban or an archive)
    // until this one ends, without making writes that only point at the shop (an order) wait.
    lockShop: async id => {
      const found = await tx.$queryRaw<{ status: string; bannedAt: Date | null }[]>`
        SELECT status::text AS status, banned_at AS "bannedAt" FROM shops WHERE id = ${id} FOR NO KEY UPDATE`
      return found[0] ?? null
    },
    rows: id => tx.shopFeature.findMany({ where: { shopId: id }, select: { key: true, enabled: true, pausedReason: true } }),
    write: async w => {
      await tx.shopFeature.upsert({
        where: { shopId_key: { shopId: w.shopId, key: w.key } },
        create: { shopId: w.shopId, key: w.key, enabled: w.enabled, note: w.note, setBy: w.actorId, setAt: w.at },
        update: { enabled: w.enabled, note: w.note, setBy: w.actorId, setAt: w.at },
      })
      // createdAt is given: left to @default(now()), Prisma stamps each query with its own time.
      await tx.shopFeatureChange.create({
        data: { shopId: w.shopId, key: w.key, enabled: w.enabled, note: w.note, actorId: w.actorId, createdAt: w.at },
      })
    },
  }, shopId, input, actorId, new Date()), { timeout: CHANGE_TIMEOUT_MS })

  try {
    return await attempt()
  } catch (e) {
    // The shop's row is held by another save (a price rule can take a while): nothing was written.
    if (isTimeout(e)) return { ok: false, status: 503, error: SHOP_BUSY_WORDS }
    if (!isUniqueRace(e)) throw e
    return await attempt()
  }
}
