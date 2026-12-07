import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { getDarazPriceState, savePriceRule } from '@/lib/daraz-price'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

// GET: the edit page's Daraz price card (Daraz price against website price, the rule). Same role as the edit page.
export async function GET(_req: NextRequest, ctx: Ctx) {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const out = await getDarazPriceState(id)
  if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
  return Response.json(out.state)
}

// PUT { mode, value }: saves the product's price rule and, when a Daraz price is stored, applies it at once.
// Changes prices, so ADMIN only.
export async function PUT(req: NextRequest, ctx: Ctx) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const { id } = await ctx.params
  const body = await req.json().catch(() => ({})) as { mode?: unknown; value?: unknown }
  try {
    const out = await savePriceRule(id, body.mode, body.value)
    if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
    // Prices show on lists and home sections, not just the product page.
    if (out.applied) revalidatePath('/', 'layout')
    return Response.json({ ...out.state, applied: out.applied })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
