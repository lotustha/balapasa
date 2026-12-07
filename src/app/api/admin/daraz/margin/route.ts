import { NextRequest } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { setShopMargin } from '@/lib/daraz-price'

export const dynamic = 'force-dynamic'

// POST { mode, value, preview? }: the house shop's default website price over Daraz (Settings → Daraz).
// preview: how many products would change, with examples, and nothing is saved. Otherwise the default is saved
// into the Daraz controls (other switches untouched) and applied to every product that follows it.
export async function POST(req: NextRequest) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const body = await req.json().catch(() => ({})) as { mode?: unknown; value?: unknown; preview?: unknown }
  try {
    const out = await setShopMargin(body.mode, body.value, body.preview === true)
    if ('error' in out) return Response.json({ error: out.error }, { status: out.status })
    if (body.preview !== true && out.changes > 0) revalidatePath('/', 'layout')
    return Response.json(out)
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
