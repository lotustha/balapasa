import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { FEATURES } from '@/lib/vendor/features'
import { shopFeatures, shopFeatureRows, shopFeatureHistory, setShopFeature } from '@/lib/vendor/features-store'

// The feature switches of one shop, for the admin screen.
// GET                           -> { features: one entry per known feature, history }
// PATCH { key, enabled, note? } -> { ok: true, features } or { error }
// ADMIN only. The middleware holds /api/admin/shops/* to the STAFF floor, so this file is the gate.
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { shopId } = await ctx.params
  // Only asked to learn whether the shop exists.
  if (!(await shopFeatures(shopId))) return Response.json({ error: 'Shop not found' }, { status: 404 })

  const [rows, history] = await Promise.all([shopFeatureRows(shopId), shopFeatureHistory(shopId)])
  const byKey = new Map(rows.map(r => [r.key, r]))
  const features = FEATURES.map(f => {
    const row = byKey.get(f.key)
    return {
      key: f.key,
      group: f.group,
      label: f.label,
      description: f.forAdmin,
      dependsOn: f.dependsOn,
      built: f.built,
      enabled: row?.enabled ?? false,
      pausedReason: row?.pausedReason ?? null,
      note: row?.note ?? null,
      setByName: row?.setByName ?? null,
      setAt: row?.setAt ?? null,
    }
  })
  return Response.json({ features, history })
}

export async function PATCH(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { shopId } = await ctx.params
  const { key, enabled, note } = await body(req)
  const result = await setShopFeature(shopId, { key, enabled, note }, guard.user.sub)
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  return Response.json({ ok: true, features: result.features })
}
