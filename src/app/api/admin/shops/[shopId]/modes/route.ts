import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { body } from '@/lib/vendor/http'
import { applyShopMode } from '@/lib/catalog/admin-modes-store'
import { MODE_DONE } from '@/lib/catalog/admin-modes'
import { forgetModeBoundaries } from '@/lib/modes-settle'

// The admin's hold on a shop, and ending a seller's holiday or maintenance.
// POST { action: 'hold' | 'release' | 'end-holiday' | 'end-maintenance', note?, confirmName? }
// ADMIN only. Every action that wrote rebuilds the storefront, as every admin vendor write does.
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ shopId: string }> }

export async function POST(req: Request, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { shopId } = await ctx.params
  const result = await applyShopMode(shopId, await body(req), guard.user.sub, new Date())
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status })
  forgetModeBoundaries()
  revalidatePath('/', 'layout')
  return Response.json({ ok: true, message: MODE_DONE[result.action] })
}
