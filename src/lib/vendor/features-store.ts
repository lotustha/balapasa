// Per-shop feature switches in the database. The rules (what may be switched on, what switching
// off takes with it, what a shop can really use) are the pure functions in features.ts; this file
// only reads and writes. Written by admin routes alone: no /api/vendor route may import it.
import 'server-only'
import { prisma } from '@/lib/prisma'
import { effectiveFeatures, planChange, isFeatureKey, type FeatureKey } from '@/lib/vendor/features'

const NOTE_MAX = 500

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

type SetResult =
  | { ok: true; features: Record<FeatureKey, boolean> }
  | { ok: false; status: 400 | 404; error: string }

/**
 * Switch one feature on or off for a shop, with whatever that drags along (planChange). Reads the
 * rows, plans and writes in one transaction; every planned write is upserted on (shopId, key) and
 * leaves one change row. A unique-constraint race with a concurrent first write is retried once.
 */
export async function setShopFeature(
  shopId: string,
  input: { key: unknown; enabled: unknown; note?: unknown },
  actorId: string,
): Promise<SetResult> {
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { status: true, bannedAt: true } })
  if (!shop) return { ok: false, status: 404, error: 'Shop not found' }
  const note = typeof input.note === 'string' ? input.note.trim().slice(0, NOTE_MAX) : null

  const attempt = (): Promise<SetResult> => prisma.$transaction(async tx => {
    const rows = await tx.shopFeature.findMany({ where: { shopId }, select: { key: true, enabled: true, pausedReason: true } })
    const on = new Set<FeatureKey>(rows.filter(r => r.enabled && isFeatureKey(r.key)).map(r => r.key as FeatureKey))
    const plan = planChange(on, input.key, input.enabled)
    if (!plan.ok) return { ok: false, status: 400, error: plan.error } as const

    const now = new Date()
    const after = new Map(rows.map(r => [r.key, { key: r.key, enabled: r.enabled, pausedReason: r.pausedReason }]))
    for (const w of plan.writes) {
      await tx.shopFeature.upsert({
        where: { shopId_key: { shopId, key: w.key } },
        create: { shopId, key: w.key, enabled: w.enabled, note, setBy: actorId, setAt: now },
        update: { enabled: w.enabled, note, setBy: actorId, setAt: now },
      })
      await tx.shopFeatureChange.create({ data: { shopId, key: w.key, enabled: w.enabled, note, actorId } })
      after.set(w.key, { key: w.key, enabled: w.enabled, pausedReason: after.get(w.key)?.pausedReason ?? null })
    }
    return { ok: true, features: effectiveFeatures([...after.values()], shop) } as const
  })

  try {
    return await attempt()
  } catch (e) {
    if (!isUniqueRace(e)) throw e
    return await attempt()
  }
}
